"""Standalone CLI tool to split a multi-speaker audio file into time-aligned speaker stems.

Example:
    python cli_split.py input.mp3 --speakers 3
"""

import argparse
import logging
from pathlib import Path
import sys

# Ensure `backend/` is importable when invoked from any working directory.
BACKEND_DIR = Path(__file__).resolve().parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.audio_processor import process_audio_job
from app.config import get_settings
from app.diarization import DiarizationEngine
from app.models import JobProcessingParams, JobStatus, OverlapMode


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="VoiceStem CLI — Split a multi-speaker audio file into time-aligned speaker MP3s."
    )
    parser.add_argument("input_file", type=Path, help="Path to input audio (.mp3, .wav, .m4a, .flac)")
    parser.add_argument(
        "--speakers",
        type=int,
        default=None,
        help="Exact number of speakers (if omitted, auto-detects between --min-speakers and --max-speakers).",
    )
    parser.add_argument("--min-speakers", type=int, default=2, help="Minimum speakers for auto-detection (default: 2).")
    parser.add_argument("--max-speakers", type=int, default=6, help="Maximum speakers for auto-detection (default: 6).")
    parser.add_argument(
        "--merge-gap-ms",
        type=int,
        default=250,
        help="Merge gaps shorter than this threshold in ms (default: 250).",
    )
    parser.add_argument(
        "--padding-ms",
        type=int,
        default=30,
        help="Boundary padding in ms around each speech segment (default: 30).",
    )
    parser.add_argument(
        "--fade-ms",
        type=int,
        default=15,
        help="Cosine fade-in/fade-out duration in ms at slice boundaries (default: 15).",
    )
    parser.add_argument(
        "--overlap-mode",
        type=str,
        default="exclusive",
        choices=["exclusive", "duck", "preserve"],
        help="How overlapping speech is handled: exclusive (no doubled voices, default), duck (-12dB), or preserve.",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=None,
        help="Directory for output speaker stems (default: ./output_<input_stem>).",
    )
    parser.add_argument(
        "--device",
        type=str,
        default=None,
        choices=["auto", "cuda", "mps", "cpu"],
        help="PyTorch compute device override (default: VOICESTEM_DEVICE or auto).",
    )
    return parser.parse_args()


def main() -> int:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(message)s",
    )
    args = parse_args()
    input_path: Path = args.input_file.resolve()

    if not input_path.exists():
        print(f"Error: Input file not found: {input_path}", file=sys.stderr)
        return 1

    settings = get_settings()
    if input_path.suffix.lower() not in settings.supported_extensions:
        print(
            f"Error: Unsupported file extension '{input_path.suffix}'. "
            f"Supported: {', '.join(settings.supported_extensions)}",
            file=sys.stderr,
        )
        return 1

    output_dir = args.output_dir.resolve() if args.output_dir else input_path.parent / f"output_{input_path.stem}"
    engine = DiarizationEngine(
        model_id=settings.diarization_model,
        hf_token=settings.hf_token,
        device_preference=args.device or settings.voicestem_device,
    )

    print(f"VoiceStem CLI | Input: {input_path.name} | Device: {engine.device} | Output: {output_dir}")

    params = JobProcessingParams(
        num_speakers=args.speakers,
        min_speakers=args.min_speakers,
        max_speakers=args.max_speakers,
        merge_gap_ms=args.merge_gap_ms,
        padding_ms=args.padding_ms,
        fade_ms=args.fade_ms,
        overlap_mode=OverlapMode(args.overlap_mode),
    )

    def on_progress(status: JobStatus, pct: int, message: str) -> None:
        print(f"[{pct:3d}%] ({status.value}) {message}")

    result = process_audio_job(
        input_path=input_path,
        output_dir=output_dir,
        params=params,
        diarize_fn=engine.diarize,
        export_format="mp3",
        bitrate=settings.mp3_bitrate,
        progress_cb=on_progress,
    )

    print("\n--- Separation Complete ---")
    print(
        f"Source duration: {result.audio_metadata.duration_sec:.3f}s "
        f"({result.audio_metadata.sample_rate} Hz, {result.audio_metadata.channels} ch)"
    )
    print(f"Detected speakers: {len(result.speakers)}")
    for spk in result.speakers:
        print(
            f"  - {spk.filename}: spoke {spk.speaking_duration_sec:.2f}s "
            f"({spk.speaking_percentage:.1f}%), {spk.segment_count} segments, "
            f"verified length {spk.exported_duration_ms:.1f} ms"
        )
    if result.overlaps:
        print(f"Overlapping speech intervals detected: {len(result.overlaps)}")
    print(f"Timestamps JSON: {result.timestamps_json_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
