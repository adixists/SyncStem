"""Tests for DiarizationEngine in-memory waveform loading (bypassing torchcodec)."""

from pathlib import Path
from types import SimpleNamespace

import numpy as np
import soundfile as sf
import torch

from app.diarization import DiarizationEngine


def test_diarization_engine_passes_in_memory_waveform_and_bypasses_torchcodec(tmp_path: Path) -> None:
    sr = 16000
    samples = np.sin(2 * np.pi * 440.0 * np.linspace(0, 1.0, sr, endpoint=False)).astype(np.float32)
    wav_path = tmp_path / "test_16k.wav"
    sf.write(str(wav_path), samples, sr, subtype="PCM_16")

    captured: dict[str, object] = {}

    class FakeAnnotation:
        def itertracks(self, yield_label: bool = False):
            assert yield_label is True
            yield SimpleNamespace(start=0.1, end=0.8), None, "SPEAKER_00"

    class FakePipeline:
        def __call__(self, audio_input, **kwargs):
            captured["audio_input"] = audio_input
            captured["kwargs"] = kwargs
            # Verify pyannote's own Audio loader accepts this dict without torchcodec
            from pyannote.audio.core.io import Audio

            audio_loader = Audio(sample_rate=16000)
            dur = audio_loader.get_duration(audio_input)
            wf, loaded_sr = audio_loader(audio_input)
            assert abs(dur - 1.0) < 1e-4
            assert loaded_sr == 16000
            assert wf.shape == (1, sr)
            return SimpleNamespace(speaker_diarization=FakeAnnotation())

    engine = DiarizationEngine(hf_token="hf_test", device_preference="cpu")
    engine._pipeline = FakePipeline()

    segments = engine.diarize(wav_path, num_speakers=2)

    assert len(segments) == 1
    assert segments[0].speaker_label == "SPEAKER_00"
    assert isinstance(captured["audio_input"], dict)
    assert isinstance(captured["audio_input"]["waveform"], torch.Tensor)
    assert captured["audio_input"]["waveform"].shape == (1, sr)
    assert captured["audio_input"]["sample_rate"] == 16000
    assert captured["kwargs"]["num_speakers"] == 2
    assert callable(captured["kwargs"]["hook"])


def test_diarization_engine_forwards_hook_progress(tmp_path: Path) -> None:
    sr = 16000
    samples = np.zeros(sr, dtype=np.float32)
    wav_path = tmp_path / "hook_16k.wav"
    sf.write(str(wav_path), samples, sr, subtype="PCM_16")

    class FakeAnnotation:
        def itertracks(self, yield_label: bool = False):
            yield SimpleNamespace(start=0.2, end=0.7), None, "SPEAKER_00"

    class FakeHookPipeline:
        def __call__(self, audio_input, hook=None, **kwargs):
            assert callable(hook)
            hook("segmentation", None, total=4, completed=2)
            hook("embeddings", None, total=10, completed=5)
            hook("discrete_diarization", None)
            return SimpleNamespace(speaker_diarization=FakeAnnotation())

    events: list[tuple[int, str]] = []
    engine = DiarizationEngine(hf_token="hf_test", device_preference="cpu")
    engine._pipeline = FakeHookPipeline()

    segments = engine.diarize(
        wav_path,
        num_speakers=2,
        progress_cb=lambda pct, msg: events.append((pct, msg)),
    )

    assert len(segments) == 1
    assert any("segmentation" in msg for _, msg in events)
    assert any("embeddings" in msg for _, msg in events)
    assert any("clustering" in msg for _, msg in events)
    assert [pct for pct, _ in events] == sorted(pct for pct, _ in events)
