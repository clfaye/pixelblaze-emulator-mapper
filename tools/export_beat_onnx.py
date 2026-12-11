"""Export the app's beat model (Beat This! Live) as one ONNX step: src/pbmapper/beats/beat_this_live.onnx and its
spectrogram filter, beat_this_live_mel.npz.

The app runs the model one 20 ms frame at a time. Each step needs the model's memory: the attention keys and
values of the frames before (up to 256 per attention layer) and the causal convolutions' last frames. In PyTorch
these grow and get trimmed; here they are fixed-size inputs and outputs, so ONNX Runtime can run the step without
PyTorch:

- each attention cache is 256 slots, the newest last; a mask lets a step attend only to slots already filled
  (``frame`` + 1 of them, at most 256), which is what the PyTorch model does while its cache is shorter;
- the rotary position of the new frame is computed from ``frame`` inside the graph;
- the convolutions' histories go in and come out as they are.

Inputs: mel (1, 1, 128) float32, frame () int64, conv0..3, k0..8, v0..8. Outputs: beat, downbeat (logits, (1,)),
then the new conv and k/v tensors in the same order. Run in an environment with torch, einops,
rotary-embedding-torch, onnx and onnxruntime (not the app's), from the repository root, on the weights file
tools/make_beat_model.py makes from the published checkpoint:

    python tools/make_beat_model.py BEAT_THIS_LIVE_SRC beat_this_live.ckpt beat_this_live.pt
    python tools/export_beat_onnx.py beat_this_live.pt src/pbmapper/beats

It checks the export against the PyTorch model, frame by frame, before writing.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # beat_this_model

import numpy as np
import torch
import torch.nn.functional as F
from beat_this_model import roformer
from beat_this_model.model import BeatThis
from beat_this_model.roformer import CausalConvBlock
from einops import rearrange, repeat
from rotary_embedding_torch import apply_rotary_emb

CACHE = 256  # the attention cache the model keeps (roformer.Attention prunes to 256)


_original_attention = roformer.Attention.forward


def fixed_cache_attention(self, x, past_kv=None, use_kv_cache=False, peek_size=None, frame_idx=0):  # type: ignore[no-untyped-def]
    """roformer.Attention.forward for one new frame with a 256-slot cache (the export's version). Attention across
    frequencies (no cache) runs as before."""
    x = self.norm(x)
    q, k, v = rearrange(self.to_qkv(x), "b n (qkv h d) -> qkv b h n d", qkv=3, h=self.heads)
    # Rotary positions as rotate_queries_or_keys(offset=frame_idx) gives them (arange(n) + frame_idx), computed from
    # the frame number in the graph (the library's own cache would freeze them at the export's frame). The attention
    # across frequencies numbers its bins this way too.
    n = q.shape[2]
    pos = torch.arange(n, dtype=torch.float32) + frame_idx.to(torch.float32)
    freqs = torch.einsum("n, f -> n f", pos, self.rotary_embed.freqs.to(torch.float32))
    freqs = repeat(freqs, "n f -> n (f r)", r=2)
    q = apply_rotary_emb(freqs, q)
    k = apply_rotary_emb(freqs, k)
    if not use_kv_cache:  # across frequencies: all bins of this frame, no cache, not causal
        out = F.scaled_dot_product_attention(q, k, v)
        if self.to_gates is not None:
            out = out * rearrange(self.to_gates(x), "b n h -> b h n 1").sigmoid()
        return self.to_out(rearrange(out, "b h n d -> b n (h d)"))
    past_k, past_v = past_kv
    k = torch.cat([past_k[:, :, 1:], k], dim=2)  # the newest frame last, 256 slots
    v = torch.cat([past_v[:, :, 1:], v], dim=2)
    filled = torch.clamp(frame_idx + 1, max=CACHE)
    slot = torch.arange(CACHE, device=x.device)
    allowed = slot >= (CACHE - filled)  # slots holding frames heard so far
    bias = torch.where(allowed, 0.0, float("-inf")).to(q.dtype).reshape(1, 1, 1, CACHE)
    out = F.scaled_dot_product_attention(q, k, v, attn_mask=bias)
    if self.to_gates is not None:
        gates = self.to_gates(x)
        out = out * rearrange(gates, "b n h -> b h n 1").sigmoid()
    out = rearrange(out, "b h n d -> b n (h d)")
    return self.to_out(out), (k, v)


class Step(torch.nn.Module):
    def __init__(self, model: BeatThis) -> None:
        super().__init__()
        self.model = model
        self.convs = [c for c in model.modules() if isinstance(c, CausalConvBlock)]
        for c in self.convs:
            c.streaming = True
            c.initialized = True

    def forward(self, mel, frame, *state):  # type: ignore[no-untyped-def]
        n = len(self.convs)
        convs, kv = state[:n], state[n:]
        for c, t in zip(self.convs, convs, strict=True):
            c.time_cache = t
        past = [(kv[2 * i], kv[2 * i + 1]) for i in range(len(kv) // 2)]
        out, present = self.model(mel, past_kv=past, use_kv_cache=True, peek_size=1, frame_idx=frame)
        flat = [t for pair in present for t in pair]
        return (out["beat"][:, -1], out["downbeat"][:, -1], *[c.time_cache for c in self.convs], *flat)


def zero_state(model: BeatThis) -> list[torch.Tensor]:
    """The step's state before the first frame: the conv histories and 256-slot caches, all zeros."""
    convs = [c for c in model.modules() if isinstance(c, CausalConvBlock)]
    for c in convs:
        c.streaming, c.initialized = True, False
    with torch.inference_mode():
        _, past = model(torch.zeros(1, 1, 128), past_kv=None, use_kv_cache=True, peek_size=1, frame_idx=0)
    state = [torch.zeros_like(c.time_cache) for c in convs]
    for k, _ in past:
        b, h, _n, d = k.shape
        state += [torch.zeros(b, h, CACHE, d), torch.zeros(b, h, CACHE, d)]
    return state


def load(path: Path) -> BeatThis:
    data = torch.load(path, map_location="cpu", weights_only=True)
    m = BeatThis(**data["hparams"])
    m.load_state_dict({k: v.float() if v.is_floating_point() else v for k, v in data["state_dict"].items()})
    return m.eval()


def main() -> None:
    src, folder = Path(sys.argv[1]), Path(sys.argv[2])
    out = folder / "beat_this_live.onnx"
    data = torch.load(src, map_location="cpu", weights_only=True)
    # The spectrogram filter and the model's label shift, for the app (pbmapper/beats/live.py).
    np.savez(
        folder / "beat_this_live_mel.npz",
        mel_fb=data["mel_fb"].numpy().astype(np.float32),
        label_shift=np.int64(data["label_shift"]),
    )
    reference = load(src)  # the PyTorch model as the app ran it, for the check
    model = load(src)
    state0 = zero_state(model)
    roformer.Attention.forward = fixed_cache_attention  # type: ignore[method-assign]
    step = Step(model).eval()
    n_conv = len(step.convs)
    names = ["mel", "frame", *[f"conv{i}" for i in range(n_conv)]]
    names += [f"{kv}{i}" for i in range((len(state0) - n_conv) // 2) for kv in ("k", "v")]
    outs = ["beat", "downbeat", *[f"new_{n}" for n in names[2:]]]
    args = (torch.zeros(1, 1, 128), torch.tensor(0, dtype=torch.int64), *state0)
    try:
        torch.onnx.export(step, args, str(out), input_names=names, output_names=outs, opset_version=17, dynamo=False)
    finally:
        roformer.Attention.forward = _original_attention  # type: ignore[method-assign]  # the check uses the real one
    print(f"wrote {out} ({out.stat().st_size / 1e6:.1f} MB)")

    # Check: 700 frames of varied input through ONNX Runtime and through the PyTorch model with its own caches.
    import onnxruntime as ort

    sess = ort.InferenceSession(str(out), providers=["CPUExecutionProvider"])
    rng = np.random.default_rng(1)
    mels = (rng.random((700, 128)) * 4).astype(np.float32)
    convs = [c for c in reference.modules() if isinstance(c, CausalConvBlock)]
    for c in convs:
        c.streaming, c.initialized = True, False
    feed = {n: t.numpy() for n, t in zip(names[2:], state0, strict=True)}
    past = None
    worst = 0.0
    with torch.inference_mode():
        for i in range(len(mels)):
            p, past = reference(
                torch.from_numpy(mels[i])[None, None], past_kv=past, use_kv_cache=True, peek_size=1, frame_idx=i
            )
            res = sess.run(None, {"mel": mels[i][None, None], "frame": np.array(i, dtype=np.int64), **feed})
            feed = dict(zip(names[2:], res[2:], strict=True))
            worst = max(
                worst,
                abs(float(p["beat"][0, -1]) - float(res[0][0])),
                abs(float(p["downbeat"][0, -1]) - float(res[1][0])),
            )
    print(f"largest difference from PyTorch over {len(mels)} frames: {worst:.2e}")
    if worst > 1e-3:
        sys.exit("The export doesn't match the PyTorch model.")


if __name__ == "__main__":
    main()
