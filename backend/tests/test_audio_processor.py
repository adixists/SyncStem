"""Unit tests for the zero-drift audio splitting pipeline."""

import json
from pathlib import Path

import numpy as np
import soundfile as sf

from app.audio_processor import (
    _find_ffmpeg,
    build_speaker_track,
    post_process_segments,
    probe_duration_ms,
    process_audio_job,
)
from app.diarization import RawDiarizationSegment
from app.models import JobProcessingParams


def test_post_process_merges_gaps_pads_and_detects_overlaps() -> None:
    raw = [
        RawDiarizationSegment(start_sec=0.50, end_sec=1.50, speaker_label="SPEAKER_01"),
        # 150ms gap -> smaller than 250ms merge_gap_ms -> should merge
        RawDiarizationSegment(start_sec=1.65, end_sec=2.40, speaker_label="SPEAKER_01"),
        # Second speaker starts at 2.30 -> overlaps with SPEAKER_01 even before padding
        RawDiarizationSegment(start_sec=2.30, end_sec=3.80, speaker_label="SPEAKER_00"),
        # Near end of 4.0s clip -> padding clamped to 4.0s
        RawDiarizationSegment(start_sec=3.99, end_sec=4.00, speaker_label="SPEAKER_00"),
    ]

    segments, overlaps, label_map = post_process_segments(
        raw_segments=raw,
        total_duration_sec=4.0,
        merge_gap_ms=250,
        padding_ms=30,
    )

    # SPEAKER_01 appeared earliest (0.50s) -> speaker_1; SPEAKER_00 -> speaker_2
    assert label_map["SPEAKER_01"] == "speaker_1"
    assert label_map["SPEAKER_00"] == "speaker_2"

    spk1_segs = [s for s in segments if s.speaker_id == "speaker_1"]
    spk2_segs = [s for s in segments if s.speaker_id == "speaker_2"]

    assert len(spk1_segs) == 1
    assert spk1_segs[0].start_sec == 0.47
    assert spk1_segs[0].end_sec == 2.43
    assert spk1_segs[0].is_overlapping is True
    assert spk1_segs[0].overlapping_speakers == ["speaker_2"]

    # SPEAKER_00's two segments were 190ms apart (<250ms), so merged + clamped to 4.0s
    assert len(spk2_segs) == 1
    assert spk2_segs[0].start_sec == 2.27
    assert spk2_segs[0].end_sec == 4.0
    assert spk2_segs[0].is_overlapping is True
    assert spk2_segs[0].overlapping_speakers == ["speaker_1"]

    assert len(overlaps) == 1
    assert overlaps[0].start_sec == 2.27
    assert overlaps[0].end_sec == 2.43
    assert overlaps[0].speakers == ["speaker_1", "speaker_2"]


def test_build_speaker_track_preserves_shape_silence_and_cosine_fades() -> None:
    sr = 16000
    duration_sec = 4.0
    n_samples = int(sr * duration_sec)
    # Constant unit amplitude signal across stereo channels
    original = np.ones((n_samples, 2), dtype=np.float32)

    segments, _, _ = post_process_segments(
        raw_segments=[RawDiarizationSegment(start_sec=1.0, end_sec=2.0, speaker_label="SPEAKER_00")],
        total_duration_sec=duration_sec,
        merge_gap_ms=250,
        padding_ms=0,
    )

    track = build_speaker_track(original, sr, segments, fade_ms=15)

    assert track.shape == original.shape
    assert track.dtype == np.float32

    # Outside [1.0s, 2.0s] must be exact zero silence
    assert np.all(track[:sr] == 0.0)
    assert np.all(track[2 * sr :] == 0.0)

    # First sample of active slice fades smoothly from 0.0; middle is ~1.0; last sample fades to 0.0
    assert np.isclose(track[sr, 0], 0.0, atol=1e-5)
    assert np.isclose(track[int(1.5 * sr), 0], 1.0, atol=1e-5)
    assert np.isclose(track[2 * sr - 1, 0], 0.0, atol=1e-5)


def test_process_audio_job_wav_end_to_end(tmp_path: Path) -> None:
    sr = 22050
    duration_sec = 3.0
    t = np.linspace(0.0, duration_sec, int(sr * duration_sec), endpoint=False, dtype=np.float32)

    # Speaker 1 tone (0.2s - 1.2s), overlap (1.1s - 1.3s), Speaker 2 tone (1.1s - 2.6s)
    audio = np.zeros((len(t), 2), dtype=np.float32)
    mask1 = (t >= 0.2) & (t <= 1.3)
    mask2 = (t >= 1.1) & (t <= 2.6)
    audio[mask1, 0] = 0.5 * np.sin(2 * np.pi * 440 * t[mask1])
    audio[mask1, 1] = 0.5 * np.sin(2 * np.pi * 440 * t[mask1])
    audio[mask2, 0] += 0.4 * np.sin(2 * np.pi * 660 * t[mask2])
    audio[mask2, 1] += 0.4 * np.sin(2 * np.pi * 660 * t[mask2])

    input_wav = tmp_path / "meeting.wav"
    sf.write(str(input_wav), audio, sr)

    def mock_diarize(
        wav_16k: Path,
        num_speakers: int | None,
        min_speakers: int | None,
        max_speakers: int | None,
    ) -> list[RawDiarizationSegment]:
        assert wav_16k.exists()
        info = sf.info(str(wav_16k))
        assert info.samplerate == 16000
        assert info.channels == 1
        return [
            RawDiarizationSegment(start_sec=0.2, end_sec=1.3, speaker_label="SPEAKER_00"),
            RawDiarizationSegment(start_sec=1.1, end_sec=2.6, speaker_label="SPEAKER_01"),
        ]

    output_dir = tmp_path / "stems"
    result = process_audio_job(
        input_path=input_wav,
        output_dir=output_dir,
        params=JobProcessingParams(num_speakers=2, merge_gap_ms=250, padding_ms=30, fade_ms=15),
        diarize_fn=mock_diarize,
        export_format="wav",
    )

    assert result.audio_metadata.sample_rate == sr
    assert result.audio_metadata.channels == 2
    assert len(result.speakers) == 2
    assert len(result.overlaps) == 1

    # Every exported track matches the exact input duration
    for spk in result.speakers:
        out_file = output_dir / spk.filename
        assert out_file.exists()
        stem_data, stem_sr = sf.read(str(out_file), dtype="float32", always_2d=True)
        assert stem_sr == sr
        assert stem_data.shape == audio.shape

    timestamps = json.loads(result.timestamps_json_path.read_text(encoding="utf-8"))
    assert len(timestamps["speakers"]) == 2
    assert len(timestamps["overlaps"]) == 1


def test_process_audio_job_mp3_exact_duration_with_ffmpeg(tmp_path: Path) -> None:
    import subprocess
    import pytest

    try:
        ffmpeg_bin = _find_ffmpeg()
    except RuntimeError:
        pytest.skip("FFmpeg not installed")

    sr = 44100
    duration_sec = 5.0
    t = np.linspace(0.0, duration_sec, int(sr * duration_sec), endpoint=False, dtype=np.float32)

    audio = np.zeros((len(t), 2), dtype=np.float32)
    m1 = (t >= 0.2) & (t <= 1.8)
    m2 = (t >= 2.0) & (t <= 3.5)
    m3 = (t >= 3.3) & (t <= 4.7)
    audio[m1, :] = 0.4 * np.sin(2 * np.pi * 330 * t[m1])[:, None]
    audio[m2, :] += 0.4 * np.sin(2 * np.pi * 520 * t[m2])[:, None]
    audio[m3, :] += 0.4 * np.sin(2 * np.pi * 740 * t[m3])[:, None]

    raw_wav = tmp_path / "source.wav"
    input_mp3 = tmp_path / "source.mp3"
    sf.write(str(raw_wav), audio, sr)
    subprocess.run(
        [ffmpeg_bin, "-y", "-i", str(raw_wav), "-c:a", "libmp3lame", "-b:a", "192k", str(input_mp3)],
        check=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )

    input_duration_ms = probe_duration_ms(input_mp3)

    def mock_diarize(wav_16k, num_speakers, min_speakers, max_speakers):
        return [
            RawDiarizationSegment(start_sec=0.2, end_sec=1.8, speaker_label="SPEAKER_00"),
            RawDiarizationSegment(start_sec=2.0, end_sec=3.5, speaker_label="SPEAKER_01"),
            RawDiarizationSegment(start_sec=3.3, end_sec=4.7, speaker_label="SPEAKER_02"),
        ]

    output_dir = tmp_path / "mp3_stems"
    result = process_audio_job(
        input_path=input_mp3,
        output_dir=output_dir,
        params=JobProcessingParams(num_speakers=3),
        diarize_fn=mock_diarize,
        export_format="mp3",
    )

    assert len(result.speakers) == 3
    assert len(result.overlaps) == 1
    for spk in result.speakers:
        stem_path = output_dir / spk.filename
        assert stem_path.exists()
        stem_ms = probe_duration_ms(stem_path)
        assert abs(stem_ms - input_duration_ms) <= 5.0


def test_process_audio_job_mpeg_container_support(tmp_path: Path) -> None:
    import subprocess
    import pytest

    try:
        ffmpeg_bin = _find_ffmpeg()
    except RuntimeError:
        pytest.skip("FFmpeg not installed")

    sr = 44100
    duration_sec = 4.0
    t = np.linspace(0.0, duration_sec, int(sr * duration_sec), endpoint=False, dtype=np.float32)

    audio = np.zeros((len(t), 2), dtype=np.float32)
    m1 = (t >= 0.2) & (t <= 1.7)
    m2 = (t >= 2.0) & (t <= 3.6)
    audio[m1, :] = 0.4 * np.sin(2 * np.pi * 400 * t[m1])[:, None]
    audio[m2, :] = 0.4 * np.sin(2 * np.pi * 600 * t[m2])[:, None]

    raw_wav = tmp_path / "source.wav"
    input_mpeg = tmp_path / "podcast.mp3.mpeg"
    sf.write(str(raw_wav), audio, sr)
    subprocess.run(
        [
            ffmpeg_bin,
            "-y",
            "-i",
            str(raw_wav),
            "-c:a",
            "mp2",
            "-b:a",
            "192k",
            "-f",
            "mpeg",
            str(input_mpeg),
        ],
        check=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )

    input_duration_ms = probe_duration_ms(input_mpeg)

    def mock_diarize(wav_16k, num_speakers, min_speakers, max_speakers):
        return [
            RawDiarizationSegment(start_sec=0.2, end_sec=1.7, speaker_label="SPEAKER_00"),
            RawDiarizationSegment(start_sec=2.0, end_sec=3.6, speaker_label="SPEAKER_01"),
        ]

    job_dir = tmp_path / "job"
    output_dir = job_dir / "stems"
    result = process_audio_job(
        input_path=input_mpeg,
        output_dir=output_dir,
        params=JobProcessingParams(num_speakers=2),
        diarize_fn=mock_diarize,
        job_id="testjob1",
        export_format="mp3",
    )

    assert len(result.speakers) == 2
    assert (job_dir / "original_preview.mp3").exists()
    for spk in result.speakers:
        stem_path = output_dir / spk.filename
        assert stem_path.exists()
        stem_ms = probe_duration_ms(stem_path)
        assert abs(stem_ms - result.audio_metadata.duration_ms) <= 5.0
        assert abs(stem_ms - input_duration_ms) <= 30.0


def test_exclusive_and_duck_overlap_modes_and_peaks() -> None:
    from app.audio_processor import compute_duck_intervals, compute_waveform_peaks
    from app.models import OverlapMode

    raw = [
        RawDiarizationSegment(start_sec=0.0, end_sec=3.0, speaker_label="SPEAKER_00"),
        # Shorter overlapping interjection inside SPEAKER_00's turn
        RawDiarizationSegment(start_sec=1.0, end_sec=1.6, speaker_label="SPEAKER_01"),
    ]

    # Exclusive mode: zero overlapping turns remain in processed segments, overlaps still flagged
    excl_segs, excl_overlaps, _ = post_process_segments(
        raw_segments=raw,
        total_duration_sec=3.5,
        merge_gap_ms=250,
        padding_ms=30,
        overlap_mode=OverlapMode.EXCLUSIVE,
    )
    assert len(excl_overlaps) == 1
    assert len(excl_segs) == 1
    assert excl_segs[0].speaker_id == "speaker_1"
    assert excl_segs[0].start_sec == 0.0

    # Duck mode: secondary speaker is ducked during overlap
    duck_segs, _, _ = post_process_segments(
        raw_segments=raw,
        total_duration_sec=3.5,
        merge_gap_ms=250,
        padding_ms=30,
        overlap_mode=OverlapMode.DUCK,
    )
    duck_map = compute_duck_intervals(duck_segs)
    assert "speaker_2" in duck_map
    assert "speaker_1" not in duck_map

    sr = 16000
    original = np.ones((int(3.5 * sr), 1), dtype=np.float32)
    spk2_segs = [s for s in duck_segs if s.speaker_id == "speaker_2"]
    ducked_track = build_speaker_track(
        original, sr, spk2_segs, fade_ms=15, duck_intervals=duck_map["speaker_2"], duck_gain=0.25
    )
    assert np.isclose(ducked_track[int(1.3 * sr), 0], 0.25, atol=1e-4)

    peaks = compute_waveform_peaks(ducked_track, num_bins=200)
    assert len(peaks) == 200
    assert all(-1.0 <= v <= 1.0 for v in peaks)
