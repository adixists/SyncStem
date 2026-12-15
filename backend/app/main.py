"""FastAPI application entrypoint and REST endpoints for VoiceStem."""

import asyncio
import logging
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

from app.config import get_settings
from app.job_manager import JobManager, sanitize_speaker_filename
from app.models import (
    JobProcessingParams,
    JobResponse,
    JobStatus,
    OverlapMode,
    RenameSpeakersRequest,
    UploadResponse,
)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)


def create_app(job_manager: Optional[JobManager] = None) -> FastAPI:
    """Create and configure the FastAPI application instance."""
    settings = get_settings()
    manager = job_manager or JobManager(settings=settings)

    app = FastAPI(
        title="VoiceStem API",
        description="Zero-drift multi-speaker audio stem separation powered by pyannote.audio",
        version="1.0.0",
    )
    app.state.job_manager = manager

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.get("/api/health")
    async def health_check() -> dict[str, object]:
        return {
            "status": "ok",
            "device": str(manager.diarization_engine.device),
            "hf_token_configured": bool(
                settings.hf_token and settings.hf_token != "hf_your_token_here"
            ),
            "supported_extensions": list(settings.supported_extensions),
        }

    @app.post("/api/upload", response_model=UploadResponse)
    async def upload_audio(
        file: UploadFile = File(...),
        num_speakers: Optional[int] = Form(default=None),
        min_speakers: int = Form(default=2),
        max_speakers: int = Form(default=6),
        merge_gap_ms: int = Form(default=250),
        overlap_mode: OverlapMode = Form(default=OverlapMode.EXCLUSIVE),
    ) -> UploadResponse:
        if not file.filename:
            raise HTTPException(status_code=400, detail="Uploaded file must have a filename.")

        ext = Path(file.filename).suffix.lower()
        if ext not in settings.supported_extensions:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Unsupported audio format '{ext}'. "
                    f"Supported formats: {', '.join(settings.supported_extensions)}"
                ),
            )

        if num_speakers is not None and (num_speakers < 1 or num_speakers > 20):
            raise HTTPException(status_code=400, detail="num_speakers must be between 1 and 20.")
        if min_speakers < 1 or max_speakers < min_speakers:
            raise HTTPException(
                status_code=400,
                detail="Invalid speaker range: ensure 1 <= min_speakers <= max_speakers.",
            )
        if merge_gap_ms < 0 or merge_gap_ms > 5000:
            raise HTTPException(
                status_code=400,
                detail="merge_gap_ms must be between 0 and 5000 milliseconds.",
            )

        params = JobProcessingParams(
            num_speakers=num_speakers,
            min_speakers=min_speakers,
            max_speakers=max_speakers,
            merge_gap_ms=merge_gap_ms,
            overlap_mode=overlap_mode,
        )

        job = manager.create_job(
            file_stream=file.file,
            original_filename=file.filename,
            params=params,
        )
        manager.schedule_job(job.job_id)

        return UploadResponse(
            job_id=job.job_id,
            status=job.status,
            message="Audio uploaded. Diarization and stem separation started.",
        )

    @app.get("/api/jobs/{job_id}", response_model=JobResponse)
    async def get_job_status(job_id: str) -> JobResponse:
        job = manager.get_job(job_id)
        if not job:
            raise HTTPException(status_code=404, detail=f"Job '{job_id}' not found.")
        if job.status == JobStatus.COMPLETED and (
            not job.original_peaks or any(not spk.peaks for spk in job.speakers)
        ):
            updated = await asyncio.to_thread(manager.ensure_job_peaks, job_id)
            if updated is not None:
                job = updated
        return job

    @app.patch("/api/jobs/{job_id}/speakers", response_model=JobResponse)
    async def rename_speakers(job_id: str, payload: RenameSpeakersRequest) -> JobResponse:
        job = manager.rename_speakers(job_id, payload.names)
        if not job:
            raise HTTPException(status_code=404, detail=f"Job '{job_id}' not found.")
        return job

    @app.get("/api/jobs/{job_id}/original")
    async def stream_original_audio(job_id: str) -> FileResponse:
        job = manager.get_job(job_id)
        if not job:
            raise HTTPException(status_code=404, detail=f"Job '{job_id}' not found.")
        orig_path = manager.get_original_audio_path(job_id)
        if not orig_path or not orig_path.exists():
            raise HTTPException(status_code=404, detail="Original audio file not found.")
        return FileResponse(path=orig_path)

    @app.get("/api/jobs/{job_id}/tracks/{speaker_id}")
    async def stream_speaker_track(job_id: str, speaker_id: str) -> FileResponse:
        job = manager.get_job(job_id)
        if not job:
            raise HTTPException(status_code=404, detail=f"Job '{job_id}' not found.")
        track_path = manager.get_speaker_track_path(job_id, speaker_id)
        if not track_path:
            raise HTTPException(status_code=404, detail=f"Track '{speaker_id}' not found.")
        return FileResponse(path=track_path, media_type="audio/mpeg")

    @app.get("/api/jobs/{job_id}/download/{speaker_id}")
    async def download_speaker_mp3(
        job_id: str,
        speaker_id: str,
        name: Optional[str] = Query(default=None),
    ) -> FileResponse:
        job = manager.get_job(job_id)
        if not job:
            raise HTTPException(status_code=404, detail=f"Job '{job_id}' not found.")
        if job.status != JobStatus.COMPLETED:
            raise HTTPException(status_code=409, detail="Job is not completed yet.")

        track_path = manager.get_speaker_track_path(job_id, speaker_id)
        if not track_path:
            raise HTTPException(status_code=404, detail=f"Speaker track '{speaker_id}' not found.")

        filename = f"{speaker_id}.mp3"
        for spk in job.speakers:
            if spk.speaker_id == speaker_id:
                filename = spk.filename
                break

        if name:
            filename = f"{sanitize_speaker_filename(name, fallback=speaker_id)}.mp3"

        return FileResponse(
            path=track_path,
            media_type="audio/mpeg",
            filename=filename,
        )

    @app.get("/api/jobs/{job_id}/download-all")
    async def download_all_stems(job_id: str) -> FileResponse:
        job = manager.get_job(job_id)
        if not job:
            raise HTTPException(status_code=404, detail=f"Job '{job_id}' not found.")
        if job.status != JobStatus.COMPLETED:
            raise HTTPException(status_code=409, detail="Job is not completed yet.")

        zip_path = manager.build_zip_archive(job_id)
        if not zip_path or not zip_path.exists():
            raise HTTPException(status_code=500, detail="Failed to package stems archive.")

        return FileResponse(
            path=zip_path,
            media_type="application/zip",
            filename=f"voicestem_{job_id}_stems.zip",
        )

    return app


app = create_app()
