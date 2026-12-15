"""Pydantic schemas and domain data models for VoiceStem."""

from enum import Enum
from typing import Optional

from pydantic import BaseModel, Field


class JobStatus(str, Enum):
    """Lifecycle states for an audio separation job."""

    QUEUED = "queued"
    DIARIZING = "diarizing"
    SPLITTING = "splitting"
    EXPORTING = "exporting"
    COMPLETED = "completed"
    FAILED = "failed"


class OverlapMode(str, Enum):
    """How simultaneous multi-speaker speech is handled in exported stems."""

    EXCLUSIVE = "exclusive"
    DUCK = "duck"
    PRESERVE = "preserve"


class SpeakerSegment(BaseModel):
    """A single time-aligned speech interval for one speaker."""

    speaker_id: str
    raw_label: str
    start_sec: float
    end_sec: float
    duration_sec: float
    is_overlapping: bool = False
    overlapping_speakers: list[str] = Field(default_factory=list)


class OverlapInterval(BaseModel):
    """An interval where two or more speakers talk simultaneously."""

    start_sec: float
    end_sec: float
    duration_sec: float
    speakers: list[str]


class SpeakerTrackInfo(BaseModel):
    """Metadata and URLs for a single generated speaker stem."""

    speaker_id: str
    raw_label: str
    display_name: str
    filename: str
    speaking_duration_sec: float
    speaking_percentage: float
    segment_count: int
    exported_duration_ms: float
    download_url: str
    stream_url: str
    peaks: list[float] = Field(default_factory=list)


class AudioMetadata(BaseModel):
    """Native properties of the uploaded source recording."""

    original_filename: str
    sample_rate: int
    channels: int
    total_samples: int
    duration_sec: float
    duration_ms: float
    format: str


class JobProcessingParams(BaseModel):
    """User-configured diarization and splitting parameters."""

    num_speakers: Optional[int] = None
    min_speakers: int = 2
    max_speakers: int = 6
    merge_gap_ms: int = 250
    padding_ms: int = 30
    fade_ms: int = 15
    overlap_mode: OverlapMode = OverlapMode.EXCLUSIVE


class UploadResponse(BaseModel):
    """Immediate response returned by POST /api/upload."""

    job_id: str
    status: JobStatus
    message: str


class JobResponse(BaseModel):
    """Full status, metadata, timestamps, and stem links for a job."""

    job_id: str
    status: JobStatus
    progress: int = Field(ge=0, le=100)
    stage_message: str
    device: Optional[str] = None
    error: Optional[str] = None
    created_at: str
    updated_at: str
    params: JobProcessingParams
    audio_metadata: Optional[AudioMetadata] = None
    detected_speaker_count: int = 0
    speakers: list[SpeakerTrackInfo] = Field(default_factory=list)
    segments: list[SpeakerSegment] = Field(default_factory=list)
    overlaps: list[OverlapInterval] = Field(default_factory=list)
    original_audio_url: Optional[str] = None
    original_peaks: list[float] = Field(default_factory=list)
    download_all_url: Optional[str] = None


class RenameSpeakersRequest(BaseModel):
    """Payload to update custom display names for detected speakers."""

    names: dict[str, str]
