"""Beat This! Live on the PC's sound, one 20 ms frame at a time, for the emulator's firmware 4 beat functions.

The model (CPJKU, JKU Linz; MIT) is a small causal transformer trained on a lot of music: it gives, for each 20 ms
of sound, how likely a beat and a downbeat are there. It runs on ONNX Runtime, one frame per step: the exported step
(tools/export_beat_onnx.py, checked there against the PyTorch model) takes the new frame and the model's memory
(attention keys and values of up to 256 frames, the convolutions' last frames) and gives the new memory back. Beats are picked from its output as the authors do for live use: a value above
the threshold that is the highest of its neighbours, at least 5 frames after the last beat.

``BeatStream.feed(samples_at_22050)`` returns the beats found in the new sound; ``times`` count seconds of sound fed.
Needs onnxruntime; ``available()`` says whether it and the model can be loaded.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from pathlib import Path

import numpy as np

log = logging.getLogger(__name__)

RATE = 22_050
HOP = 441  # 20 ms
N_FFT = 1024
FPS = RATE / HOP  # 50
MODEL_FILE = Path(__file__).with_name("beat_this_live.onnx")
MEL_FILE = Path(__file__).with_name("beat_this_live_mel.npz")  # its spectrogram's filter and label shift
THRESHOLD = 1.0  # on the model's output (logits), as the authors' live post-processing
COOLDOWN = 5  # frames between beats
DOWN_COOLDOWN = 10


def available() -> str:
    """'' if the model can run here, else why not."""
    try:
        import onnxruntime  # noqa: F401
    except Exception as e:  # missing or broken install
        return f"the beat model needs ONNX Runtime ({e})"
    for f in (MODEL_FILE, MEL_FILE):
        if not f.exists():
            return f"the beat model file is missing ({f.name})"
    return ""


@dataclass
class Beat:
    time: float  # seconds of sound fed when the beat fell
    downbeat: bool
    strength: float  # 0..1: how sure the model is (its beat probability)
    down_strength: float  # 0..1: its downbeat probability at that beat


class BeatStream:
    """Feeds sound to the model frame by frame and picks the beats."""

    def __init__(self, threads: int = 1) -> None:
        import onnxruntime as ort

        opts = ort.SessionOptions()
        opts.intra_op_num_threads = threads  # one core is plenty: about 4 ms per 20 ms frame
        opts.inter_op_num_threads = 1
        self.session = ort.InferenceSession(str(MODEL_FILE), opts, providers=["CPUExecutionProvider"])
        inputs = self.session.get_inputs()
        self.state_names = [i.name for i in inputs[2:]]  # conv0.., k0, v0, ..
        self.state: dict[str, np.ndarray] = {i.name: np.zeros(i.shape, dtype=np.float32) for i in inputs[2:]}
        mel = np.load(MEL_FILE)
        self.shift = -int(mel["label_shift"])  # the model answers this many frames early
        self.fb = mel["mel_fb"].astype(np.float32)  # (513, 128)
        n = np.arange(N_FFT)
        self.window = (0.5 - 0.5 * np.cos(2 * np.pi * n / N_FFT)).astype(np.float32)  # periodic Hann
        self.norm = float(np.sqrt(N_FFT))  # torchaudio's normalized="frame_length" (torch.stft normalized=True)
        # Sound: the model's frame k is centred on sample k * HOP (its spectrogram is centred), so frame k is made
        # once sample k * HOP + N_FFT / 2 has arrived; the first frames see reflected padding, as in training.
        self.buf = np.zeros(0, dtype=np.float32)
        self.fed = 0  # samples fed in total
        self.frame = 0  # frames made
        self.win_b: list[float] = []
        self.win_d: list[float] = []
        self.last_beat = -(10**9)
        self.last_down = -(10**9)
        self.beat_prob = 0.0  # the latest beat probability (for the sound values panel)

    def mel(self, chunk: np.ndarray) -> np.ndarray:
        spec = np.abs(np.fft.rfft(chunk * self.window)) / self.norm
        out: np.ndarray = np.log1p(1000.0 * (spec @ self.fb)).astype(np.float32)
        return out

    def feed(self, samples: np.ndarray) -> list[Beat]:
        x = np.asarray(samples, dtype=np.float32)
        if self.fed == 0 and len(x):
            # Reflect-pad the start as the training spectrogram does (centred frames).
            pad = x[1 : N_FFT // 2 + 1][::-1]
            self.buf = (
                np.concatenate([pad, x])
                if len(pad) == N_FFT // 2
                else np.concatenate([np.zeros(N_FFT // 2, np.float32), x])
            )
        else:
            self.buf = np.concatenate([self.buf, x])
        self.fed += len(x)
        beats: list[Beat] = []
        # buf[0] is sample (frame * HOP - N_FFT/2) of the sound.
        while len(self.buf) >= N_FFT:
            beats += self._step(self.mel(self.buf[:N_FFT]))
            self.buf = self.buf[HOP:]
        return beats

    def _step(self, mel: np.ndarray) -> list[Beat]:
        res = self.session.run(
            None, {"mel": mel[None, None], "frame": np.array(self.frame, dtype=np.int64), **self.state}
        )
        self.state = dict(zip(self.state_names, res[2:], strict=True))
        b = float(res[0][0])
        d = float(res[1][0])
        t = self.frame
        self.frame += 1
        self.beat_prob = 1 / (1 + np.exp(-b))
        # The authors' shifted causal local max, with a window of `shift` frames each side: decide the frame in the
        # middle once the frames after it are in. A model trained to answer `shift` frames early then puts the beat
        # at the newest frame.
        s = max(1, self.shift)
        self.win_b = ([*self.win_b, b])[-(2 * s + 1) :]
        self.win_d = ([*self.win_d, d])[-(2 * s + 1) :]
        if len(self.win_b) < 2 * s + 1:
            return []
        cb, cd = self.win_b[s], self.win_d[s]
        nb = max(self.win_b[:s] + self.win_b[s + 1 :])
        nd = max(self.win_d[:s] + self.win_d[s + 1 :])
        out: list[Beat] = []
        if cb >= THRESHOLD and cb >= nb and t - self.last_beat >= COOLDOWN:
            self.last_beat = t
            down = cd >= THRESHOLD and cd >= nd and t - self.last_down >= DOWN_COOLDOWN
            if down:
                self.last_down = t
            when = (t + self.shift - s) / FPS
            out.append(Beat(when, down, 1 / (1 + float(np.exp(-cb))), 1 / (1 + float(np.exp(-cd)))))
        return out
