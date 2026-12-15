"""API endpoint tests for VoiceStem FastAPI server."""

from pathlib import Path
import time
import zipfile

from fastapi.testclient import TestClient
import numpy as np
import soundfile as sf

from app.config import Settings
from app.diarization import RawDiarizationSegment
from app.job_manager import JobManager
from app.main import create_app


def _make_test_wav(path: Path, sr: int = 16000, duration_sec: float = 2.0) -> None:
    t = np.linspace(0.0, duration_sec, int(sr * duration_sec), endpoint=False, dtype=np.float32)
    wave = 0.4 * np.sin(2 * np.pi * 440.0 * t)
    sf.write(str(path), wave, sr)


def test_api_upload_status_rename_and_zip_with_mocked_diarizer(tmp_path: Path, monkeypatch) -> None:
    settings = Settings(voicestem_storage_dir=tmp_path / "storage", hf_token="hf_test_token")

    def fake_diarize(
        wav_16k: Path,
        num_speakers: int | None,
        min_speakers: int | None,
        max_speakers: int | None,
    ) -> list[RawDiarizationSegment]:
        return [
            RawDiarizationSegment(start_sec=0.1, end_sec=0.9, speaker_label="SPEAKER_00"),
            RawDiarizationSegment(start_sec=1.1, end_sec=1.9, speaker_label="SPEAKER_01"),
        ]

    # Stub MP3 export with WAV writing when FFmpeg is absent in test environment.
    import app.audio_processor as ap

    orig_export = ap.export_speaker_track

    def export_wav_fallback(track, sample_rate, output_path, work_dir, expected_duration_ms, bitrate="192k"):
        try:
            return orig_export(track, sample_rate, output_path, work_dir, expected_duration_ms, bitrate)
        except RuntimeError as exc:
            if "FFmpeg was not found" in str(exc):
                sf.write(str(output_path), track, sample_rate, format="WAV", subtype="PCM_16")
                return expected_duration_ms
            raise

    monkeypatch.setattr(ap, "export_speaker_track", export_wav_fallback)

    manager = JobManager(settings=settings, diarize_fn=fake_diarize)
    app = create_app(job_manager=manager)

    input_wav = tmp_path / "sample.wav"
    _make_test_wav(input_wav)

    with TestClient(app) as client:
        health = client.get("/api/health")
        assert health.status_code == 200
        assert health.json()["status"] == "ok"

        with input_wav.open("rb") as f:
            upload_res = client.post(
                "/api/upload",
                files={"file": ("sample.wav", f, "audio/wav")},
                data={"num_speakers": "2", "merge_gap_ms": "250"},
            )
        assert upload_res.status_code == 200
        job_id = upload_res.json()["job_id"]

        # Wait briefly for background thread completion
        job_data = None
        for _ in range(40):
            res = client.get(f"/api/jobs/{job_id}")
            assert res.status_code == 200
            job_data = res.json()
            if job_data["status"] in {"completed", "failed"}:
                break
            time.sleep(0.1)

        assert job_data is not None
        assert job_data["status"] == "completed", job_data.get("error")
        assert job_data["detected_speaker_count"] == 2
        assert len(job_data["speakers"]) == 2

        # Rename speakers and verify updated filenames in download & zip
        rename_res = client.patch(
            f"/api/jobs/{job_id}/speakers",
            json={"names": {"speaker_1": "Host", "speaker_2": "Guest 1"}},
        )
        assert rename_res.status_code == 200
        renamed = rename_res.json()
        assert renamed["speakers"][0]["filename"] == "Host.mp3"
        assert renamed["speakers"][1]["filename"] == "Guest_1.mp3"

        dl_res = client.get(f"/api/jobs/{job_id}/download/speaker_1")
        assert dl_res.status_code == 200
        assert 'filename="Host.mp3"' in dl_res.headers.get("content-disposition", "")

        zip_res = client.get(f"/api/jobs/{job_id}/download-all")
        assert zip_res.status_code == 200
        zip_path = tmp_path / "out.zip"
        zip_path.write_bytes(zip_res.content)

        with zipfile.ZipFile(zip_path, "r") as zf:
            names = set(zf.namelist())
            assert names == {"Host.mp3", "Guest_1.mp3", "diarization_timestamps.json"}
