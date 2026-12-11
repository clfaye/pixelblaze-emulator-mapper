"""Make the app's beat model file from a Beat This! Live checkpoint (CPJKU; MIT code and weights).

Keeps only what the app needs: the model's weights (half precision), its settings and the mel filter bank of
Beat This!'s spectrogram, so the app needs neither torchaudio nor the training checkpoint, and loads the file with
torch.load(weights_only=True). Run in an environment with torch and torchaudio and the beat_this_live sources:

    python tools/make_beat_model.py BEAT_THIS_LIVE_SRC CHECKPOINT.ckpt beat_this_live.pt

then tools/export_beat_onnx.py turns that into the ONNX model the app runs.

The checkpoints are at https://cloud.cp.jku.at/index.php/s/xe57reQoRJzrw9N (beat_this_live.ckpt).
"""

import inspect
import pathlib
import sys

src, ckpt, out = (pathlib.Path(a) for a in sys.argv[1:4])
sys.path.insert(0, str(src))

import torch  # noqa: E402
from beat_this.model.beat_tracker import BeatThis  # noqa: E402
from beat_this.preprocessing import LogMelSpect  # noqa: E402

pathlib.PosixPath = pathlib.WindowsPath  # type: ignore[misc]  # the checkpoints hold Linux paths
ck = torch.load(ckpt, map_location="cpu", weights_only=False)
allowed = set(inspect.signature(BeatThis).parameters)
hp = {k: v for k, v in ck["hyper_parameters"].items() if k in allowed}
state = {
    k[len("model.") :]: (v.half() if v.is_floating_point() else v)
    for k, v in ck["state_dict"].items()
    if k.startswith("model.")
}
fb = LogMelSpect().spect_class.mel_scale.fb  # (513, 128): the exact filter of Beat This!'s spectrogram
torch.save(
    {
        "format": 1,
        "source": f"Beat This! Live ({ckpt.name}), CPJKU, MIT licence",
        "hparams": hp,
        "label_shift": int(ck["hyper_parameters"].get("label_shift", 0)),
        "state_dict": state,
        "mel_fb": fb.float(),
    },
    out,
)
print(f"{out}: {out.stat().st_size / 1e6:.1f} MB, settings {hp}")
