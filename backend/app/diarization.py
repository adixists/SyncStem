"""Speaker diarization wrapper around pyannote/speaker-diarization-community-1."""

from dataclasses import dataclass
import logging
from pathlib import Path
import threading
from typing import Any, Callable, Optional

import numpy as np
import soundfile as sf
import torch

from app.config import get_settings, resolve_torch_device

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class RawDiarizationSegment:
    """Unprocessed speaker turn emitted by the diarization model."""

    start_sec: float
    end_sec: float
    speaker_label: str


class DiarizationEngine:
    """Lazy-loading thread-safe wrapper for pyannote speaker diarization."""

    def __init__(
        self,
        model_id: Optional[str] = None,
        hf_token: Optional[str] = None,
        device_preference: Optional[str] = None,
    ) -> None:
        settings = get_settings()
        self.model_id = model_id or settings.diarization_model
        self.hf_token = hf_token or settings.hf_token
        self.device_preference = device_preference or settings.voicestem_device
        self._pipeline: Any = None
        self._device: Optional[torch.device] = None
        self._lock = threading.Lock()

    @property
    def device(self) -> torch.device:
        if self._device is None:
            self._device = resolve_torch_device(self.device_preference)
        return self._device

    def _load_pipeline(self) -> Any:
        if self._pipeline is not None:
            return self._pipeline

        with self._lock:
            if self._pipeline is not None:
                return self._pipeline

            if not self.hf_token or self.hf_token == "hf_your_token_here":
                raise RuntimeError(
                    "HF_TOKEN is missing or not configured. Set a valid Hugging Face token in .env "
                    f"and accept the terms for {self.model_id}."
                )

            try:
                from pyannote.audio import Pipeline
            except ImportError as exc:
                raise RuntimeError(
                    "pyannote.audio is not installed. Run `pip install -r requirements.txt`."
                ) from exc

            logger.info("Loading diarization pipeline %s on device=%s", self.model_id, self.device)
            try:
                # pyannote.audio >= 4.x uses `token=`, while 3.x uses `use_auth_token=`.
                try:
                    pipeline = Pipeline.from_pretrained(self.model_id, token=self.hf_token)
                except TypeError:
                    pipeline = Pipeline.from_pretrained(self.model_id, use_auth_token=self.hf_token)
            except Exception as exc:
                raise RuntimeError(
                    f"Failed to load '{self.model_id}' from Hugging Face. Ensure HF_TOKEN is valid "
                    f"and you have accepted the model conditions at https://huggingface.co/{self.model_id}. "
                    f"Original error: {exc}"
                ) from exc

            if pipeline is None:
                raise RuntimeError(
                    f"Pipeline.from_pretrained('{self.model_id}') returned None. "
                    "Verify your HF_TOKEN and model access permissions."
                )

            pipeline.to(self.device)
            if self.device.type == "cuda":
                torch.set_float32_matmul_precision("high")
            self._pipeline = pipeline
            return self._pipeline

    def _extract_segments(self, annotation: Any) -> list[RawDiarizationSegment]:
        segments: list[RawDiarizationSegment] = []
        for turn, _, speaker_label in annotation.itertracks(yield_label=True):
            start = float(turn.start)
            end = float(turn.end)
            if end > start:
                segments.append(
                    RawDiarizationSegment(
                        start_sec=start,
                        end_sec=end,
                        speaker_label=str(speaker_label),
                    )
                )
        segments.sort(key=lambda s: (s.start_sec, s.end_sec, s.speaker_label))
        return segments

    def _run_pipeline(
        self,
        wav_16k_mono_path: Path,
        num_speakers: Optional[int] = None,
        min_speakers: Optional[int] = 2,
        max_speakers: Optional[int] = 6,
        progress_cb: Optional[Callable[[int, str], None]] = None,
    ) -> Any:
        pipeline = self._load_pipeline()

        kwargs: dict[str, Any] = {}
        if num_speakers is not None:
            kwargs["num_speakers"] = int(num_speakers)
        else:
            if min_speakers is not None:
                kwargs["min_speakers"] = int(min_speakers)
            if max_speakers is not None:
                kwargs["max_speakers"] = int(max_speakers)

        logger.info(
            "Running diarization on %s (device=%s) with params=%s",
            wav_16k_mono_path.name,
            self.device,
            kwargs,
        )
        # Preload WAV in-memory as (channel, time) float32 tensor so pyannote.audio 4.x
        # bypasses torchcodec (which requires shared FFmpeg DLLs on Windows).
        audio_np, sample_rate = sf.read(str(wav_16k_mono_path), dtype="float32", always_2d=True)
        waveform = torch.from_numpy(np.ascontiguousarray(audio_np.T))
        audio_input = {
            "waveform": waveform,
            "sample_rate": int(sample_rate),
            "uri": wav_16k_mono_path.stem,
        }

        last_reported_pct = -1

        def diarization_hook(
            step_name: str,
            step_artefact: Any = None,
            file: Any = None,
            total: Optional[int] = None,
            completed: Optional[int] = None,
        ) -> None:
            nonlocal last_reported_pct
            if progress_cb is None:
                return

            pct: Optional[int] = None
            msg = ""
            if step_name == "segmentation" and total:
                frac = min(1.0, max(0.0, (completed or 0) / max(1, total)))
                pct = 35 + int(frac * 11)  # 35% -> 46%
                msg = f"AI Speaker Detection: segmentation ({completed or 0}/{total})..."
            elif step_name == "embeddings" and total:
                frac = min(1.0, max(0.0, (completed or 0) / max(1, total)))
                pct = 46 + int(frac * 16)  # 46% -> 62%
                msg = f"AI Speaker Detection: voice embeddings ({completed or 0}/{total})..."
            elif step_name == "discrete_diarization":
                pct = 63
                msg = "AI Speaker Detection: clustering speaker turns..."

            if pct is not None and pct > last_reported_pct:
                last_reported_pct = pct
                progress_cb(pct, msg)

        try:
            try:
                return pipeline(audio_input, hook=diarization_hook, **kwargs)
            except TypeError:
                return pipeline(audio_input, **kwargs)
        finally:
            if self.device.type == "cuda":
                torch.cuda.empty_cache()

    def diarize(
        self,
        wav_16k_mono_path: Path,
        num_speakers: Optional[int] = None,
        min_speakers: Optional[int] = 2,
        max_speakers: Optional[int] = 6,
        progress_cb: Optional[Callable[[int, str], None]] = None,
    ) -> list[RawDiarizationSegment]:
        """Run diarization on a 16 kHz mono WAV file and return sorted speaker turns."""
        output = self._run_pipeline(
            wav_16k_mono_path,
            num_speakers=num_speakers,
            min_speakers=min_speakers,
            max_speakers=max_speakers,
            progress_cb=progress_cb,
        )
        # Support both pyannote 4.x DiarizeOutput (`.speaker_diarization`) and 3.x Annotation.
        annotation = getattr(output, "speaker_diarization", output)
        return self._extract_segments(annotation)

    def diarize_dual(
        self,
        wav_16k_mono_path: Path,
        num_speakers: Optional[int] = None,
        min_speakers: Optional[int] = 2,
        max_speakers: Optional[int] = 6,
        progress_cb: Optional[Callable[[int, str], None]] = None,
    ) -> tuple[list[RawDiarizationSegment], list[RawDiarizationSegment]]:
        """Return both overlapping (`speaker_diarization`) and single-speaker (`exclusive_speaker_diarization`) turns."""
        output = self._run_pipeline(
            wav_16k_mono_path,
            num_speakers=num_speakers,
            min_speakers=min_speakers,
            max_speakers=max_speakers,
            progress_cb=progress_cb,
        )
        overlapping_ann = getattr(output, "speaker_diarization", output)
        exclusive_ann = getattr(output, "exclusive_speaker_diarization", None)
        overlapping = self._extract_segments(overlapping_ann)
        exclusive = self._extract_segments(exclusive_ann) if exclusive_ann is not None else overlapping
        return overlapping, exclusive
