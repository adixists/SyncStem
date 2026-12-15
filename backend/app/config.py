"""Application configuration and PyTorch device resolution."""

from functools import lru_cache
import os
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv
from pydantic import BaseModel, Field
import torch

# Resolve project directories and load .env from backend/ or repository root.
APP_DIR = Path(__file__).resolve().parent
BACKEND_DIR = APP_DIR.parent
ROOT_DIR = BACKEND_DIR.parent

for env_candidate in (BACKEND_DIR / ".env", ROOT_DIR / ".env"):
    if env_candidate.exists():
        load_dotenv(env_candidate, override=False)


class Settings(BaseModel):
    """Runtime settings loaded from environment variables and .env."""

    hf_token: Optional[str] = Field(default_factory=lambda: os.getenv("HF_TOKEN"))
    voicestem_device: str = Field(default_factory=lambda: os.getenv("VOICESTEM_DEVICE", "auto"))
    backend_host: str = Field(default_factory=lambda: os.getenv("BACKEND_HOST", "0.0.0.0"))
    backend_port: int = Field(default_factory=lambda: int(os.getenv("BACKEND_PORT", "8000")))
    cors_origins: str = Field(
        default_factory=lambda: os.getenv(
            "CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"
        )
    )
    voicestem_storage_dir: Path = Field(
        default_factory=lambda: Path(
            os.getenv("VOICESTEM_STORAGE_DIR", str(BACKEND_DIR / "storage"))
        )
    )

    supported_extensions: tuple[str, ...] = (
        ".mp3",
        ".wav",
        ".m4a",
        ".flac",
        ".ogg",
        ".mpeg",
        ".mpg",
        ".mp4",
        ".aac",
        ".opus",
        ".webm",
    )
    diarization_model: str = "pyannote/speaker-diarization-community-1"
    mp3_bitrate: str = "192k"

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached application settings and ensure storage directory exists."""
    settings = Settings()
    settings.voicestem_storage_dir.mkdir(parents=True, exist_ok=True)
    return settings


def resolve_torch_device(preferred: str = "auto") -> torch.device:
    """Detect the best available compute device (cuda -> mps -> cpu)."""
    choice = (preferred or "auto").strip().lower()
    if choice == "cuda":
        if torch.cuda.is_available():
            return torch.device("cuda")
        raise RuntimeError("CUDA was explicitly requested, but torch.cuda.is_available() is False.")
    if choice == "mps":
        if hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
            return torch.device("mps")
        raise RuntimeError("MPS was explicitly requested, but Apple MPS is not available.")
    if choice == "cpu":
        return torch.device("cpu")

    if torch.cuda.is_available():
        return torch.device("cuda")
    if hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
        return torch.device("mps")
    return torch.device("cpu")
