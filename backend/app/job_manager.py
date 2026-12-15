"""Async background job orchestration and disk persistence for VoiceStem."""

import asyncio
from datetime import datetime, timezone
import json
import logging
from pathlib import Path
import re
import shutil
import threading
from typing import BinaryIO, Optional
import uuid
import zipfile

from app.audio_processor import (
    DiarizeFn,
    compute_peaks_from_file,
    process_audio_job,
    write_timestamps_json,
)
from app.config import Settings, get_settings
from app.diarization import DiarizationEngine
from app.models import (
    JobProcessingParams,
    JobResponse,
    JobStatus,
)

logger = logging.getLogger(__name__)


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def sanitize_speaker_filename(name: str, fallback: str = "speaker") -> str:
    """Convert a user-supplied speaker display name into a safe MP3 filename stem."""
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", name.strip()).strip("._-")
    return cleaned[:64] if cleaned else fallback


class JobManager:
    """Manages job directories, async execution, speaker renaming, and ZIP packaging."""

    def __init__(
        self,
        settings: Optional[Settings] = None,
        diarization_engine: Optional[DiarizationEngine] = None,
        diarize_fn: Optional[DiarizeFn] = None,
    ) -> None:
        self.settings = settings or get_settings()
        self.storage_dir = self.settings.voicestem_storage_dir
        self.storage_dir.mkdir(parents=True, exist_ok=True)
        self.diarization_engine = diarization_engine or DiarizationEngine(
            model_id=self.settings.diarization_model,
            hf_token=self.settings.hf_token,
            device_preference=self.settings.voicestem_device,
        )
        self._custom_diarize_fn = diarize_fn
        self._jobs: dict[str, JobResponse] = {}
        self._lock = threading.Lock()
        self._pipeline_lock = threading.Lock()
        self._tasks: dict[str, asyncio.Task[None]] = {}
        self._load_existing_jobs()

    def _job_dir(self, job_id: str) -> Path:
        return self.storage_dir / job_id

    def _job_json_path(self, job_id: str) -> Path:
        return self._job_dir(job_id) / "job.json"

    def _load_existing_jobs(self) -> None:
        """Reload previously persisted jobs from disk on startup."""
        for child in self.storage_dir.iterdir():
            if not child.is_dir():
                continue
            meta_file = child / "job.json"
            if meta_file.exists():
                try:
                    data = json.loads(meta_file.read_text(encoding="utf-8"))
                    job = JobResponse.model_validate(data)
                    # Any in-flight job interrupted by a server restart is marked failed.
                    if job.status not in {JobStatus.COMPLETED, JobStatus.FAILED}:
                        job = job.model_copy(
                            update={
                                "status": JobStatus.FAILED,
                                "error": "Processing was interrupted by a server restart.",
                                "stage_message": "Interrupted by server restart.",
                                "updated_at": _utc_now_iso(),
                            }
                        )
                    self._jobs[job.job_id] = job
                except Exception as exc:
                    logger.warning("Skipping corrupt job metadata %s: %s", meta_file, exc)

    def _save_job(self, job: JobResponse) -> None:
        with self._lock:
            self._jobs[job.job_id] = job
            meta_path = self._job_json_path(job.job_id)
            meta_path.parent.mkdir(parents=True, exist_ok=True)
            meta_path.write_text(job.model_dump_json(indent=2), encoding="utf-8")

    def get_job(self, job_id: str) -> Optional[JobResponse]:
        with self._lock:
            return self._jobs.get(job_id)

    def create_job(
        self,
        file_stream: BinaryIO,
        original_filename: str,
        params: JobProcessingParams,
    ) -> JobResponse:
        """Persist uploaded file and create a new queued job record."""
        job_id = uuid.uuid4().hex[:12]
        job_dir = self._job_dir(job_id)
        stems_dir = job_dir / "stems"
        stems_dir.mkdir(parents=True, exist_ok=True)

        ext = Path(original_filename).suffix.lower() or ".mp3"
        input_path = job_dir / f"original{ext}"
        with input_path.open("wb") as out_file:
            shutil.copyfileobj(file_stream, out_file)

        now = _utc_now_iso()
        job = JobResponse(
            job_id=job_id,
            status=JobStatus.QUEUED,
            progress=0,
            stage_message="Queued for audio decoding and speaker detection...",
            device=str(self.diarization_engine.device),
            created_at=now,
            updated_at=now,
            params=params,
            original_audio_url=f"/api/jobs/{job_id}/original",
        )
        self._save_job(job)
        return job

    def schedule_job(self, job_id: str) -> None:
        """Launch background execution inside the active asyncio event loop."""
        task = asyncio.create_task(self._run_job_async(job_id))
        self._tasks[job_id] = task
        task.add_done_callback(lambda _: self._tasks.pop(job_id, None))

    async def _run_job_async(self, job_id: str) -> None:
        await asyncio.to_thread(self.run_job_sync, job_id)

    def run_job_sync(self, job_id: str) -> None:
        """Execute the full separation pipeline synchronously inside a worker thread."""
        job = self.get_job(job_id)
        if not job:
            return

        job_dir = self._job_dir(job_id)
        stems_dir = job_dir / "stems"
        original_candidates = list(job_dir.glob("original.*"))
        if not original_candidates:
            self._mark_failed(job_id, "Uploaded original audio file is missing on disk.")
            return
        input_path = original_candidates[0]
        original_name = input_path.name

        def on_progress(status: JobStatus, progress: int, message: str) -> None:
            current = self.get_job(job_id)
            if not current:
                return
            updated = current.model_copy(
                update={
                    "status": status,
                    "progress": progress,
                    "stage_message": message,
                    "error": None,
                    "updated_at": _utc_now_iso(),
                }
            )
            self._save_job(updated)

        diarize_callable = self._custom_diarize_fn or self.diarization_engine.diarize

        if self._pipeline_lock.locked():
            on_progress(
                JobStatus.QUEUED,
                2,
                "Waiting in queue for active diarization job to finish...",
            )

        with self._pipeline_lock:
            try:
                result = process_audio_job(
                    input_path=input_path,
                    output_dir=stems_dir,
                    params=job.params,
                    diarize_fn=diarize_callable,
                    job_id=job_id,
                    original_filename=original_name,
                    export_format="mp3",
                    bitrate=self.settings.mp3_bitrate,
                    progress_cb=on_progress,
                )

                current = self.get_job(job_id)
                if not current:
                    return

                completed = current.model_copy(
                    update={
                        "status": JobStatus.COMPLETED,
                        "progress": 100,
                        "stage_message": "All speaker tracks exported and duration-verified.",
                        "error": None,
                        "updated_at": _utc_now_iso(),
                        "audio_metadata": result.audio_metadata,
                        "detected_speaker_count": len(result.speakers),
                        "speakers": result.speakers,
                        "segments": result.segments,
                        "overlaps": result.overlaps,
                        "original_audio_url": f"/api/jobs/{job_id}/original",
                        "original_peaks": result.original_peaks,
                        "download_all_url": f"/api/jobs/{job_id}/download-all",
                    }
                )
                self._save_job(completed)
            except Exception as exc:
                logger.exception("Job %s failed", job_id)
                self._mark_failed(job_id, str(exc))

    def _mark_failed(self, job_id: str, error_message: str) -> None:
        current = self.get_job(job_id)
        if not current:
            return
        failed = current.model_copy(
            update={
                "status": JobStatus.FAILED,
                "error": error_message,
                "stage_message": f"Failed: {error_message}",
                "updated_at": _utc_now_iso(),
            }
        )
        self._save_job(failed)

    def get_original_audio_path(self, job_id: str) -> Optional[Path]:
        job_dir = self._job_dir(job_id)
        preview = job_dir / "original_preview.mp3"
        if preview.exists():
            return preview
        matches = list(job_dir.glob("original.*"))
        return matches[0] if matches else None

    def get_speaker_track_path(self, job_id: str, speaker_id: str) -> Optional[Path]:
        track_path = self._job_dir(job_id) / "stems" / f"{speaker_id}.mp3"
        return track_path if track_path.exists() else None

    def ensure_job_peaks(self, job_id: str) -> Optional[JobResponse]:
        """Compute and persist lightweight waveform peaks if missing on a completed job."""
        job = self.get_job(job_id)
        if not job or job.status != JobStatus.COMPLETED:
            return job
        needs_orig = not job.original_peaks
        needs_stems = any(not spk.peaks for spk in job.speakers)
        if not needs_orig and not needs_stems:
            return job

        orig_peaks = job.original_peaks
        if needs_orig:
            orig_path = self.get_original_audio_path(job_id)
            if orig_path and orig_path.exists():
                try:
                    orig_peaks = compute_peaks_from_file(orig_path)
                except Exception as exc:
                    logger.warning("Failed computing original peaks for %s: %s", job_id, exc)

        updated_speakers = []
        for spk in job.speakers:
            if spk.peaks:
                updated_speakers.append(spk)
                continue
            stem_path = self.get_speaker_track_path(job_id, spk.speaker_id)
            peaks: list[float] = []
            if stem_path and stem_path.exists():
                try:
                    peaks = compute_peaks_from_file(stem_path)
                except Exception as exc:
                    logger.warning("Failed computing stem peaks for %s/%s: %s", job_id, spk.speaker_id, exc)
            updated_speakers.append(spk.model_copy(update={"peaks": peaks}))

        updated_job = job.model_copy(
            update={
                "original_peaks": orig_peaks,
                "speakers": updated_speakers,
                "updated_at": _utc_now_iso(),
            }
        )
        self._save_job(updated_job)
        return updated_job

    def rename_speakers(self, job_id: str, names: dict[str, str]) -> Optional[JobResponse]:
        """Update custom display names & download filenames for speakers in a completed job."""
        job = self.get_job(job_id)
        if not job:
            return None

        used_stems: set[str] = set()
        updated_speakers = []
        for spk in job.speakers:
            new_display = names.get(spk.speaker_id, spk.display_name).strip() or spk.display_name
            stem = sanitize_speaker_filename(new_display, fallback=spk.speaker_id)
            candidate = stem
            suffix = 2
            while candidate.lower() in used_stems:
                candidate = f"{stem}_{suffix}"
                suffix += 1
            used_stems.add(candidate.lower())

            updated_speakers.append(
                spk.model_copy(
                    update={
                        "display_name": new_display,
                        "filename": f"{candidate}.mp3",
                    }
                )
            )

        updated_job = job.model_copy(
            update={
                "speakers": updated_speakers,
                "updated_at": _utc_now_iso(),
            }
        )
        self._save_job(updated_job)

        # Keep diarization_timestamps.json synchronized with updated speaker display names.
        if updated_job.audio_metadata is not None:
            timestamps_path = self._job_dir(job_id) / "stems" / "diarization_timestamps.json"
            write_timestamps_json(
                output_path=timestamps_path,
                audio_metadata=updated_job.audio_metadata,
                speakers=updated_job.speakers,
                segments=updated_job.segments,
                overlaps=updated_job.overlaps,
            )

        return updated_job

    def build_zip_archive(self, job_id: str) -> Optional[Path]:
        """Package all speaker MP3s (using custom filenames) + diarization_timestamps.json into a ZIP."""
        job = self.get_job(job_id)
        if not job or job.status != JobStatus.COMPLETED:
            return None

        job_dir = self._job_dir(job_id)
        stems_dir = job_dir / "stems"
        zip_path = job_dir / f"voicestem_{job_id}.zip"

        with zipfile.ZipFile(zip_path, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
            for spk in job.speakers:
                src_mp3 = stems_dir / f"{spk.speaker_id}.mp3"
                if src_mp3.exists():
                    zf.write(src_mp3, arcname=spk.filename)

            timestamps_json = stems_dir / "diarization_timestamps.json"
            if timestamps_json.exists():
                zf.write(timestamps_json, arcname="diarization_timestamps.json")

        return zip_path
