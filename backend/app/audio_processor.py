"""Core zero-drift audio decoding, segment post-processing, track splitting, and MP3 export."""

from dataclasses import dataclass
import inspect
import json
import logging
from pathlib import Path
import shutil
import subprocess
import tempfile
from typing import Callable, Optional

import numpy as np
import soundfile as sf

from app.diarization import RawDiarizationSegment
from app.models import (
    AudioMetadata,
    JobProcessingParams,
    JobStatus,
    OverlapInterval,
    OverlapMode,
    SpeakerSegment,
    SpeakerTrackInfo,
)

logger = logging.getLogger(__name__)

ProgressCallback = Callable[[JobStatus, int, str], None]
DiarizeFn = Callable[[Path, Optional[int], Optional[int], Optional[int]], list[RawDiarizationSegment]]


@dataclass
class ProcessingResult:
    """Complete output of the zero-drift audio separation pipeline."""

    audio_metadata: AudioMetadata
    speakers: list[SpeakerTrackInfo]
    segments: list[SpeakerSegment]
    overlaps: list[OverlapInterval]
    original_peaks: list[float]
    timestamps_json_path: Path


def compute_waveform_peaks(audio: np.ndarray, num_bins: int = 1200) -> list[float]:
    """
    Downsample a float32 audio array (N, C) or (N,) into interleaved [max, min]
    peak pairs for instant browser WaveSurfer rendering without full RAM decoding.
    """
    if audio.size == 0:
        return []
    mono = audio.mean(axis=1) if audio.ndim == 2 else audio
    n = len(mono)
    num_pairs = min(max(1, num_bins // 2), n)

    step = n // num_pairs
    usable = step * num_pairs
    if step >= 1 and usable > 0:
        chunks = mono[:usable].reshape(num_pairs, step)
        pos = chunks.max(axis=1)
        neg = chunks.min(axis=1)
    else:
        pos = mono
        neg = mono

    peak_abs = float(max(np.max(np.abs(pos)), np.max(np.abs(neg)), 1e-6))
    if peak_abs > 1.0:
        pos = pos / peak_abs
        neg = neg / peak_abs

    interleaved = np.empty(len(pos) * 2, dtype=np.float32)
    interleaved[0::2] = np.clip(pos, -1.0, 1.0)
    interleaved[1::2] = np.clip(neg, -1.0, 1.0)
    return [round(float(v), 4) for v in interleaved]


def compute_peaks_from_file(audio_path: Path, num_bins: int = 1200) -> list[float]:
    """Stream an audio file at 1 kHz mono via FFmpeg to compute lightweight waveform peaks."""
    ffmpeg_bin = _find_ffmpeg()
    proc = subprocess.run(
        [
            ffmpeg_bin,
            "-v",
            "error",
            "-i",
            str(audio_path),
            "-vn",
            "-ac",
            "1",
            "-ar",
            "1000",
            "-f",
            "f32le",
            "-",
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )
    if proc.returncode != 0 or not proc.stdout:
        raise RuntimeError(
            f"Failed to compute waveform peaks for {audio_path.name}: {proc.stderr.decode(errors='ignore')}"
        )
    mono = np.frombuffer(proc.stdout, dtype=np.float32)
    return compute_waveform_peaks(mono, num_bins=num_bins)


def _find_winget_binary(name: str) -> Optional[str]:
    """Check Windows WinGet Links/Packages directories when PATH has not refreshed."""
    import os

    local_app_data = os.environ.get("LOCALAPPDATA")
    if not local_app_data:
        return None
    winget_root = Path(local_app_data) / "Microsoft" / "WinGet"
    candidates = [winget_root / "Links" / f"{name}.exe"]
    packages_dir = winget_root / "Packages"
    if packages_dir.exists():
        candidates.extend(packages_dir.glob(f"Gyan.FFmpeg*/*/bin/{name}.exe"))
    for candidate in candidates:
        if candidate.is_file():
            return str(candidate)
    return None


def _find_ffmpeg() -> str:
    """Locate the ffmpeg executable on PATH, Windows WinGet, or via imageio-ffmpeg."""
    ffmpeg_bin = shutil.which("ffmpeg") or _find_winget_binary("ffmpeg")
    if ffmpeg_bin:
        return ffmpeg_bin
    try:
        import imageio_ffmpeg  # type: ignore

        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        pass
    raise RuntimeError(
        "FFmpeg was not found on your system PATH. Please install FFmpeg "
        "(see README.md for OS-specific commands) and ensure `ffmpeg` is accessible."
    )


def _find_ffprobe() -> Optional[str]:
    """Locate ffprobe on PATH or Windows WinGet if available."""
    return shutil.which("ffprobe") or _find_winget_binary("ffprobe")


def _run_subprocess(cmd: list[str]) -> str:
    """Run a subprocess command and raise a descriptive RuntimeError on failure."""
    proc = subprocess.run(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(
            f"Command {' '.join(cmd)} failed (exit {proc.returncode}): {proc.stderr.strip()}"
        )
    return proc.stdout


def probe_duration_ms(audio_path: Path) -> float:
    """Measure the exact duration of an audio file in milliseconds."""
    ffprobe_bin = _find_ffprobe()
    if ffprobe_bin:
        out = _run_subprocess(
            [
                ffprobe_bin,
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                str(audio_path),
            ]
        ).strip()
        if out and out != "N/A":
            return round(float(out) * 1000.0, 3)

    # Fallback: soundfile info (supports WAV, FLAC, OGG, and libsndfile >=1.1 MP3)
    try:
        info = sf.info(str(audio_path))
        return round((info.frames / info.samplerate) * 1000.0, 3)
    except Exception:
        pass

    # Fallback: pydub (uses ffmpeg internally if present)
    from pydub import AudioSegment

    seg = AudioSegment.from_file(str(audio_path))
    return float(len(seg))


def load_native_audio(input_path: Path, work_dir: Path) -> tuple[np.ndarray, int]:
    """
    Step A: Decode the uploaded audio at its native sample rate and channel count
    into a float32 NumPy array of shape (N, channels).
    """
    ext = input_path.suffix.lower()

    # For lossless formats natively supported by libsndfile, read directly with zero overhead.
    if ext in {".wav", ".flac", ".ogg"}:
        try:
            audio, sr = sf.read(str(input_path), dtype="float32", always_2d=True)
            return np.ascontiguousarray(audio, dtype=np.float32), int(sr)
        except RuntimeError:
            pass

    # For MP3/M4A/MPEG/container formats, decode audio stream with FFmpeg preserving native SR & channels.
    ffmpeg_bin = _find_ffmpeg()
    native_wav = work_dir / "native_decoded.wav"
    _run_subprocess(
        [
            ffmpeg_bin,
            "-y",
            "-i",
            str(input_path),
            "-vn",
            "-c:a",
            "pcm_f32le",
            str(native_wav),
        ]
    )
    audio, sr = sf.read(str(native_wav), dtype="float32", always_2d=True)
    return np.ascontiguousarray(audio, dtype=np.float32), int(sr)


def prepare_diarization_wav(
    input_path: Path,
    native_audio: np.ndarray,
    native_sr: int,
    work_dir: Path,
) -> Path:
    """
    Step B: Convert a temporary copy to 16 kHz mono WAV strictly for pyannote diarization.
    """
    wav_16k = work_dir / "diarization_16k_mono.wav"

    try:
        ffmpeg_bin = _find_ffmpeg()
        _run_subprocess(
            [
                ffmpeg_bin,
                "-y",
                "-i",
                str(input_path),
                "-vn",
                "-ac",
                "1",
                "-ar",
                "16000",
                "-c:a",
                "pcm_s16le",
                str(wav_16k),
            ]
        )
        return wav_16k
    except RuntimeError:
        # Pure-Python fallback via torchaudio (or numpy/scipy) if FFmpeg is unavailable.
        mono = native_audio.mean(axis=1)
        if native_sr != 16000:
            try:
                import torch
                import torchaudio

                tensor = torch.from_numpy(mono).unsqueeze(0)
                tensor = torchaudio.functional.resample(tensor, orig_freq=native_sr, new_freq=16000)
                resampled = tensor.squeeze(0).cpu().numpy()
            except ImportError:
                target_len = max(1, int(round(len(mono) * 16000.0 / native_sr)))
                x_old = np.linspace(0.0, 1.0, len(mono), endpoint=False)
                x_new = np.linspace(0.0, 1.0, target_len, endpoint=False)
                resampled = np.interp(x_new, x_old, mono).astype(np.float32)
        else:
            resampled = mono
        sf.write(str(wav_16k), resampled, 16000, subtype="PCM_16")
        return wav_16k


def _merge_intervals(intervals: list[tuple[float, float]], max_gap_sec: float) -> list[tuple[float, float]]:
    """Merge sorted [start, end] intervals when gap < max_gap_sec (or overlapping)."""
    if not intervals:
        return []
    sorted_iv = sorted(intervals, key=lambda x: (x[0], x[1]))
    merged: list[tuple[float, float]] = [sorted_iv[0]]
    for start, end in sorted_iv[1:]:
        prev_start, prev_end = merged[-1]
        gap = start - prev_end
        if gap < max_gap_sec or gap <= 0.0:
            merged[-1] = (prev_start, max(prev_end, end))
        else:
            merged.append((start, end))
    return merged


def detect_overlaps(segments: list[SpeakerSegment]) -> list[OverlapInterval]:
    """Identify time intervals where two or more distinct speakers are active simultaneously."""
    events: list[tuple[float, int, str]] = []
    for seg in segments:
        events.append((seg.start_sec, 1, seg.speaker_id))
        events.append((seg.end_sec, -1, seg.speaker_id))

    if not events:
        return []

    # Sort by timestamp; process removals (-1) before additions (+1) at identical timestamps.
    events.sort(key=lambda e: (e[0], e[1]))

    active: dict[str, int] = {}
    overlaps: list[OverlapInterval] = []
    prev_t = events[0][0]

    for t, delta, spk in events:
        if t > prev_t and len(active) >= 2:
            speakers = sorted(active.keys())
            if overlaps and overlaps[-1].speakers == speakers and abs(overlaps[-1].end_sec - prev_t) < 1e-6:
                new_end = round(t, 4)
                overlaps[-1] = OverlapInterval(
                    start_sec=overlaps[-1].start_sec,
                    end_sec=new_end,
                    duration_sec=round(new_end - overlaps[-1].start_sec, 4),
                    speakers=speakers,
                )
            else:
                s_t = round(prev_t, 4)
                e_t = round(t, 4)
                if e_t > s_t:
                    overlaps.append(
                        OverlapInterval(
                            start_sec=s_t,
                            end_sec=e_t,
                            duration_sec=round(e_t - s_t, 4),
                            speakers=speakers,
                        )
                    )

        if delta > 0:
            active[spk] = active.get(spk, 0) + 1
        else:
            count = active.get(spk, 0) - 1
            if count <= 0:
                active.pop(spk, None)
            else:
                active[spk] = count
        prev_t = t

    return overlaps


def resolve_exclusive_segments(segments: list[SpeakerSegment]) -> list[SpeakerSegment]:
    """
    Resolve any overlapping multi-speaker intervals so every timestamp belongs to at most
    one dominant speaker (longest active turn wins, preventing doubled voices across stems).
    """
    if not segments:
        return []

    boundaries = sorted({seg.start_sec for seg in segments} | {seg.end_sec for seg in segments})
    chosen: list[tuple[float, float, str, str]] = []

    for i in range(len(boundaries) - 1):
        t0, t1 = boundaries[i], boundaries[i + 1]
        if t1 - t0 < 1e-4:
            continue
        mid = 0.5 * (t0 + t1)
        active = [seg for seg in segments if seg.start_sec <= mid <= seg.end_sec]
        if not active:
            continue
        winner = max(
            active,
            key=lambda s: (round(s.duration_sec, 4), -s.start_sec, s.speaker_id),
        )
        if (
            chosen
            and chosen[-1][2] == winner.speaker_id
            and abs(chosen[-1][1] - t0) < 1e-3
        ):
            prev_s, _, spk_id, raw_lbl = chosen[-1]
            chosen[-1] = (prev_s, t1, spk_id, raw_lbl)
        else:
            chosen.append((t0, t1, winner.speaker_id, winner.raw_label))

    return [
        SpeakerSegment(
            speaker_id=spk_id,
            raw_label=raw_lbl,
            start_sec=round(s, 4),
            end_sec=round(e, 4),
            duration_sec=round(e - s, 4),
            is_overlapping=False,
            overlapping_speakers=[],
        )
        for s, e, spk_id, raw_lbl in chosen
        if round(e - s, 4) > 0.0
    ]


def compute_duck_intervals(segments: list[SpeakerSegment]) -> dict[str, list[tuple[float, float]]]:
    """
    For 'duck' overlap mode, identify intervals where each speaker is secondary to a
    simultaneous speaker with a longer active turn.
    """
    if not segments:
        return {}
    boundaries = sorted({seg.start_sec for seg in segments} | {seg.end_sec for seg in segments})
    duck_map: dict[str, list[tuple[float, float]]] = {}

    for i in range(len(boundaries) - 1):
        t0, t1 = boundaries[i], boundaries[i + 1]
        if t1 - t0 < 1e-4:
            continue
        mid = 0.5 * (t0 + t1)
        active = [seg for seg in segments if seg.start_sec <= mid <= seg.end_sec]
        if len(active) < 2:
            continue
        winner = max(
            active,
            key=lambda s: (round(s.duration_sec, 4), -s.start_sec, s.speaker_id),
        )
        for seg in active:
            if seg.speaker_id != winner.speaker_id:
                ivs = duck_map.setdefault(seg.speaker_id, [])
                if ivs and abs(ivs[-1][1] - t0) < 1e-3:
                    ivs[-1] = (ivs[-1][0], t1)
                else:
                    ivs.append((t0, t1))
    return duck_map


def post_process_segments(
    raw_segments: list[RawDiarizationSegment],
    total_duration_sec: float,
    merge_gap_ms: int = 250,
    padding_ms: int = 30,
    overlap_mode: OverlapMode = OverlapMode.PRESERVE,
    min_blip_ms: int = 80,
) -> tuple[list[SpeakerSegment], list[OverlapInterval], dict[str, str]]:
    """
    Step D: Filter micro-blips, merge micro-pauses per speaker, apply boundary padding
    clamped to [0, duration], assign canonical speaker_1..speaker_K IDs, and handle overlaps.
    """
    if not raw_segments:
        return [], [], {}

    merge_gap_sec = max(0.0, merge_gap_ms / 1000.0)
    pad_sec = max(0.0, padding_ms / 1000.0)
    min_blip_sec = max(0.0, min_blip_ms / 1000.0)

    grouped: dict[str, list[tuple[float, float]]] = {}
    for seg in raw_segments:
        s = max(0.0, min(total_duration_sec, float(seg.start_sec)))
        e = max(0.0, min(total_duration_sec, float(seg.end_sec)))
        if e > s:
            grouped.setdefault(seg.speaker_label, []).append((s, e))

    # Order speakers deterministically by their earliest speech onset.
    ordered_raw_labels = sorted(
        grouped.keys(),
        key=lambda lbl: (min(iv[0] for iv in grouped[lbl]), lbl),
    )

    label_to_id: dict[str, str] = {
        raw_lbl: f"speaker_{idx}" for idx, raw_lbl in enumerate(ordered_raw_labels, start=1)
    }

    processed: list[SpeakerSegment] = []
    for raw_lbl in ordered_raw_labels:
        speaker_id = label_to_id[raw_lbl]
        # 1. Merge gaps smaller than merge_gap_ms.
        merged = _merge_intervals(grouped[raw_lbl], max_gap_sec=merge_gap_sec)
        # 2. Drop isolated ultra-short frame blips (<80ms) if the speaker has longer turns.
        if min_blip_sec > 0.0:
            long_merged = [iv for iv in merged if (iv[1] - iv[0]) >= min_blip_sec]
            if long_merged:
                merged = long_merged
        # 3. Add boundary padding clamped to [0, total_duration_sec].
        padded = [
            (max(0.0, s - pad_sec), min(total_duration_sec, e + pad_sec))
            for s, e in merged
        ]
        # 4. Re-merge any segments that now touch or overlap due to padding.
        final_intervals = _merge_intervals(padded, max_gap_sec=0.0)

        for s, e in final_intervals:
            s_round = round(s, 4)
            e_round = round(e, 4)
            if e_round > s_round:
                processed.append(
                    SpeakerSegment(
                        speaker_id=speaker_id,
                        raw_label=raw_lbl,
                        start_sec=s_round,
                        end_sec=e_round,
                        duration_sec=round(e_round - s_round, 4),
                    )
                )

    processed.sort(key=lambda s: (s.start_sec, s.end_sec, s.speaker_id))
    overlaps = detect_overlaps(processed)

    if overlap_mode == OverlapMode.EXCLUSIVE:
        processed = resolve_exclusive_segments(processed)
        return processed, overlaps, label_to_id

    # Annotate segments with overlap flags for UI and timestamp JSON metadata.
    if overlaps:
        annotated: list[SpeakerSegment] = []
        for seg in processed:
            overlapping_others: set[str] = set()
            for ov in overlaps:
                if ov.start_sec < seg.end_sec and ov.end_sec > seg.start_sec:
                    for spk in ov.speakers:
                        if spk != seg.speaker_id:
                            overlapping_others.add(spk)
            if overlapping_others:
                annotated.append(
                    seg.model_copy(
                        update={
                            "is_overlapping": True,
                            "overlapping_speakers": sorted(overlapping_others),
                        }
                    )
                )
            else:
                annotated.append(seg)
        processed = annotated

    return processed, overlaps, label_to_id


def build_speaker_track(
    original_audio: np.ndarray,
    sample_rate: int,
    segments: list[SpeakerSegment],
    fade_ms: int = 15,
    duck_intervals: Optional[list[tuple[float, float]]] = None,
    duck_gain: float = 0.25,
) -> np.ndarray:
    """
    Steps E & F: Allocate a zeroed float32 array matching original_audio's exact shape
    and copy each speaker's segments with smooth cosine fade-in/fade-out edges.
    """
    track = np.zeros_like(original_audio, dtype=np.float32)
    total_samples = original_audio.shape[0]
    fade_samples_target = max(0, int(round((fade_ms / 1000.0) * sample_rate)))

    for seg in segments:
        start_sample = max(0, min(total_samples, int(round(seg.start_sec * sample_rate))))
        end_sample = max(start_sample, min(total_samples, int(round(seg.end_sec * sample_rate))))
        slice_len = end_sample - start_sample
        if slice_len <= 0:
            continue

        slice_audio = original_audio[start_sample:end_sample].copy()
        eff_fade = min(fade_samples_target, slice_len // 2)

        if eff_fade > 0:
            t = np.linspace(0.0, np.pi, eff_fade, dtype=np.float32)
            fade_in = (0.5 * (1.0 - np.cos(t)))[:, np.newaxis]
            fade_out = (0.5 * (1.0 + np.cos(t)))[:, np.newaxis]
            slice_audio[:eff_fade] *= fade_in
            slice_audio[-eff_fade:] *= fade_out

        track[start_sample:end_sample] = slice_audio

    if duck_intervals:
        gain_env = np.ones(total_samples, dtype=np.float32)
        for d_start, d_end in duck_intervals:
            s_idx = max(0, min(total_samples, int(round(d_start * sample_rate))))
            e_idx = max(s_idx, min(total_samples, int(round(d_end * sample_rate))))
            if e_idx <= s_idx:
                continue
            gain_env[s_idx:e_idx] = duck_gain
            ramp = min(fade_samples_target, (e_idx - s_idx) // 2)
            if ramp > 0:
                t = np.linspace(0.0, np.pi, ramp, dtype=np.float32)
                down = 1.0 - (1.0 - duck_gain) * 0.5 * (1.0 - np.cos(t))
                up = duck_gain + (1.0 - duck_gain) * 0.5 * (1.0 - np.cos(t))
                gain_env[s_idx : s_idx + ramp] = np.minimum(gain_env[s_idx : s_idx + ramp], down)
                gain_env[e_idx - ramp : e_idx] = np.minimum(gain_env[e_idx - ramp : e_idx], up)
        track *= gain_env[:, np.newaxis]

    return track


def export_speaker_track(
    track: np.ndarray,
    sample_rate: int,
    output_path: Path,
    work_dir: Path,
    expected_duration_ms: float,
    bitrate: str = "192k",
) -> float:
    """
    Step G: Export a speaker's time-aligned array to 192 kbps MP3 (or WAV if requested)
    and verify that the exported duration matches the input duration.
    """
    output_path.parent.mkdir(parents=True, exist_ok=True)
    channels = track.shape[1] if track.ndim == 2 else 1

    if output_path.suffix.lower() == ".wav":
        sf.write(str(output_path), track, sample_rate, subtype="PCM_16")
        exported_ms = probe_duration_ms(output_path)
        return exported_ms

    ffmpeg_bin = _find_ffmpeg()
    temp_wav = work_dir / f"{output_path.stem}_export.wav"
    sf.write(str(temp_wav), track, sample_rate, subtype="FLOAT")

    try:
        _run_subprocess(
            [
                ffmpeg_bin,
                "-y",
                "-i",
                str(temp_wav),
                "-c:a",
                "libmp3lame",
                "-b:a",
                bitrate,
                "-ar",
                str(sample_rate),
                "-ac",
                str(channels),
                str(output_path),
            ]
        )
    except RuntimeError:
        # Fallback via pydub if direct FFmpeg invocation fails.
        from pydub import AudioSegment

        AudioSegment.converter = ffmpeg_bin
        seg = AudioSegment.from_wav(str(temp_wav))
        seg.export(str(output_path), format="mp3", bitrate=bitrate)
    finally:
        try:
            temp_wav.unlink(missing_ok=True)
        except OSError:
            pass

    exported_ms = probe_duration_ms(output_path)
    drift_ms = abs(exported_ms - expected_duration_ms)
    if drift_ms > 50.0:
        raise RuntimeError(
            f"Duration verification failed for {output_path.name}: "
            f"expected {expected_duration_ms:.3f} ms, got {exported_ms:.3f} ms (drift={drift_ms:.3f} ms)"
        )
    logger.info(
        "Verified %s duration: expected=%.3f ms, exported=%.3f ms (drift=%.3f ms)",
        output_path.name,
        expected_duration_ms,
        exported_ms,
        drift_ms,
    )
    return exported_ms


def write_timestamps_json(
    output_path: Path,
    audio_metadata: AudioMetadata,
    speakers: list[SpeakerTrackInfo],
    segments: list[SpeakerSegment],
    overlaps: list[OverlapInterval],
) -> Path:
    """Persist structured diarization timestamps and overlap metadata as JSON."""
    payload = {
        "audio_metadata": audio_metadata.model_dump(),
        "speakers": [spk.model_dump() for spk in speakers],
        "segments": [seg.model_dump() for seg in segments],
        "overlaps": [ov.model_dump() for ov in overlaps],
    }
    output_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return output_path


def process_audio_job(
    input_path: Path,
    output_dir: Path,
    params: JobProcessingParams,
    diarize_fn: DiarizeFn,
    job_id: Optional[str] = None,
    original_filename: Optional[str] = None,
    export_format: str = "mp3",
    bitrate: str = "192k",
    progress_cb: Optional[ProgressCallback] = None,
) -> ProcessingResult:
    """
    Execute the complete zero-drift multi-speaker splitting pipeline (Steps A through G).
    Used identically by both the FastAPI background worker and cli_split.py.
    """

    def report(status: JobStatus, pct: int, msg: str) -> None:
        if progress_cb:
            progress_cb(status, pct, msg)

    output_dir.mkdir(parents=True, exist_ok=True)
    display_input_name = original_filename or input_path.name

    with tempfile.TemporaryDirectory(prefix="voicestem_", ignore_cleanup_errors=True) as tmp:
        work_dir = Path(tmp)

        # Step A: Load native audio into float32 NumPy array.
        report(JobStatus.QUEUED, 10, "Decoding source audio at native sample rate...")
        original_audio, sample_rate = load_native_audio(input_path, work_dir)
        total_samples, channels = original_audio.shape
        if total_samples == 0:
            raise RuntimeError("Uploaded audio file contains 0 samples.")

        duration_sec = total_samples / float(sample_rate)
        duration_ms = round(duration_sec * 1000.0, 3)

        audio_metadata = AudioMetadata(
            original_filename=display_input_name,
            sample_rate=sample_rate,
            channels=channels,
            total_samples=total_samples,
            duration_sec=round(duration_sec, 4),
            duration_ms=duration_ms,
            format=input_path.suffix.lstrip(".").lower() or "mp3",
        )

        original_peaks = compute_waveform_peaks(original_audio)

        # Step B: Create 16 kHz mono WAV strictly for pyannote.
        report(JobStatus.DIARIZING, 25, "Preparing 16 kHz mono stream for AI speaker detection...")
        wav_16k = prepare_diarization_wav(input_path, original_audio, sample_rate, work_dir)

        # Ensure browser WaveSurfer preview works for container formats like .mpeg/.mpg/.mp4.
        if job_id and input_path.suffix.lower() in {".mpeg", ".mpg", ".mp4", ".webm", ".aac", ".opus"}:
            try:
                ffmpeg_bin = _find_ffmpeg()
                preview_mp3 = output_dir.parent / "original_preview.mp3"
                _run_subprocess(
                    [
                        ffmpeg_bin,
                        "-y",
                        "-i",
                        str(input_path),
                        "-vn",
                        "-c:a",
                        "libmp3lame",
                        "-b:a",
                        bitrate,
                        str(preview_mp3),
                    ]
                )
            except Exception as exc:
                logger.warning("Could not create browser preview MP3 for %s: %s", input_path.name, exc)

        # Step C: Run diarization with granular sub-step progress when supported.
        report(JobStatus.DIARIZING, 35, "Running AI speaker diarization (pyannote)...")
        diarize_self = getattr(diarize_fn, "__self__", None)
        exclusive_raw_segments: Optional[list[RawDiarizationSegment]] = None

        if (
            params.overlap_mode == OverlapMode.EXCLUSIVE
            and diarize_self is not None
            and hasattr(diarize_self, "diarize_dual")
        ):
            raw_segments, exclusive_raw_segments = diarize_self.diarize_dual(
                wav_16k,
                params.num_speakers,
                params.min_speakers,
                params.max_speakers,
                progress_cb=lambda pct, msg: report(JobStatus.DIARIZING, pct, msg),
            )
        else:
            sig = inspect.signature(diarize_fn)
            if "progress_cb" in sig.parameters:
                raw_segments = diarize_fn(
                    wav_16k,
                    params.num_speakers,
                    params.min_speakers,
                    params.max_speakers,
                    progress_cb=lambda pct, msg: report(JobStatus.DIARIZING, pct, msg),
                )
            else:
                raw_segments = diarize_fn(
                    wav_16k,
                    params.num_speakers,
                    params.min_speakers,
                    params.max_speakers,
                )

        if not raw_segments:
            raise RuntimeError(
                "No speech segments were detected in the audio recording. "
                "Ensure the file contains audible speech."
            )

        # Step D: Merge micro-pauses, apply boundary padding, and resolve/detect overlaps.
        report(JobStatus.SPLITTING, 65, "Aligning speaker timestamps and resolving overlaps...")
        if params.overlap_mode == OverlapMode.EXCLUSIVE and exclusive_raw_segments:
            # Compute overlap metadata from raw multi-label diarization, and clean single-speaker
            # turns from pyannote's exclusive diarization reconstruction.
            _, raw_overlaps, _ = post_process_segments(
                raw_segments=raw_segments,
                total_duration_sec=duration_sec,
                merge_gap_ms=params.merge_gap_ms,
                padding_ms=0,
                overlap_mode=OverlapMode.PRESERVE,
            )
            segments, _, label_to_id = post_process_segments(
                raw_segments=exclusive_raw_segments,
                total_duration_sec=duration_sec,
                merge_gap_ms=params.merge_gap_ms,
                padding_ms=params.padding_ms,
                overlap_mode=OverlapMode.EXCLUSIVE,
            )
            overlaps = raw_overlaps
        else:
            segments, overlaps, label_to_id = post_process_segments(
                raw_segments=raw_segments,
                total_duration_sec=duration_sec,
                merge_gap_ms=params.merge_gap_ms,
                padding_ms=params.padding_ms,
                overlap_mode=params.overlap_mode,
            )

        duck_map = (
            compute_duck_intervals(segments)
            if params.overlap_mode == OverlapMode.DUCK
            else {}
        )

        # Group processed segments by speaker_id.
        segments_by_speaker: dict[str, list[SpeakerSegment]] = {}
        for seg in segments:
            segments_by_speaker.setdefault(seg.speaker_id, []).append(seg)

        # Inverse mapping for raw_label lookup.
        id_to_raw = {spk_id: raw_lbl for raw_lbl, spk_id in label_to_id.items()}
        speaker_ids = sorted(
            segments_by_speaker.keys(),
            key=lambda sid: int(sid.split("_")[-1]) if sid.split("_")[-1].isdigit() else 999,
        )

        speakers_info: list[SpeakerTrackInfo] = []
        ext = export_format.lower().lstrip(".")
        total_speakers = len(speaker_ids)

        for idx, speaker_id in enumerate(speaker_ids, start=1):
            spk_segments = segments_by_speaker[speaker_id]
            raw_label = id_to_raw[speaker_id]
            pct_base = 70 + int((idx - 1) / max(1, total_speakers) * 25)
            report(
                JobStatus.SPLITTING,
                pct_base,
                f"Synthesizing zero-drift track for {speaker_id} ({idx}/{total_speakers})...",
            )

            # Steps E & F: Build silent array + copy slices with cosine fade edges.
            track = build_speaker_track(
                original_audio=original_audio,
                sample_rate=sample_rate,
                segments=spk_segments,
                fade_ms=params.fade_ms,
                duck_intervals=duck_map.get(speaker_id),
            )
            stem_peaks = compute_waveform_peaks(track)

            # Step G: Export MP3 and verify exact duration match.
            report(
                JobStatus.EXPORTING,
                min(96, pct_base + 10),
                f"Exporting 192 kbps MP3 for {speaker_id}...",
            )
            filename = f"{speaker_id}.{ext}"
            out_path = output_dir / filename
            exported_ms = export_speaker_track(
                track=track,
                sample_rate=sample_rate,
                output_path=out_path,
                work_dir=work_dir,
                expected_duration_ms=duration_ms,
                bitrate=bitrate,
            )

            speaking_sec = round(sum(seg.duration_sec for seg in spk_segments), 3)
            speaking_pct = round((speaking_sec / duration_sec) * 100.0, 2) if duration_sec > 0 else 0.0

            default_display = f"Speaker {speaker_id.split('_')[-1]}"
            download_url = f"/api/jobs/{job_id}/download/{speaker_id}" if job_id else str(out_path)
            stream_url = f"/api/jobs/{job_id}/tracks/{speaker_id}" if job_id else str(out_path)

            speakers_info.append(
                SpeakerTrackInfo(
                    speaker_id=speaker_id,
                    raw_label=raw_label,
                    display_name=default_display,
                    filename=filename,
                    speaking_duration_sec=speaking_sec,
                    speaking_percentage=speaking_pct,
                    segment_count=len(spk_segments),
                    exported_duration_ms=exported_ms,
                    download_url=download_url,
                    stream_url=stream_url,
                    peaks=stem_peaks,
                )
            )

        timestamps_path = output_dir / "diarization_timestamps.json"
        write_timestamps_json(
            output_path=timestamps_path,
            audio_metadata=audio_metadata,
            speakers=speakers_info,
            segments=segments,
            overlaps=overlaps,
        )

        report(JobStatus.COMPLETED, 100, "All speaker stems exported and duration-verified.")

        return ProcessingResult(
            audio_metadata=audio_metadata,
            speakers=speakers_info,
            segments=segments,
            overlaps=overlaps,
            original_peaks=original_peaks,
            timestamps_json_path=timestamps_path,
        )
