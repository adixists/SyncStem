# VoiceStem

**VoiceStem** is a production-ready web application and CLI tool that splits multi-speaker audio recordings (`.mp3`, `.wav`, `.m4a`, `.flac`, `.ogg`) into individual, **zero-drift, time-aligned speaker tracks**—one track per speaker—preserving exact original duration and silence gaps so every stem stays 100% synchronized in any audio/video editor.

---

## Key Capabilities

- **Zero-Drift Sample-Locked Splitting**: Decodes the source audio at its native sample rate and channel count into a `float32` NumPy array, allocates pure-silence `np.zeros_like(original_audio)` buffers per speaker, copies speech slices into their exact sample indices, and applies **15 ms cosine fade-in / fade-out** edges to prevent clicks or pops.
- **Boundary-Safe Post-Processing**: Merges intra-speaker pauses shorter than `merge_gap_ms` (default `250 ms`), adds a `30 ms` safety padding buffer around speech boundaries (clamped to `[0, duration]`), retains overlapping speech on each active speaker's track, and flags overlap timestamps in JSON metadata.
- **Synchronized Multi-Track Studio UI**: React 18 + TypeScript + Tailwind CSS + `wavesurfer.js` studio featuring master Play/Pause + timeline scrubber, original mix track, per-speaker waveforms, inline speaker renaming (updates downloaded MP3 & ZIP filenames), Mute/Solo controls, speaking-time stats, and one-click `.ZIP` export.
- **Standalone CLI**: Run `python cli_split.py input.mp3 --speakers 3` directly from the terminal using the exact same splitting engine.

---

## Project Structure

```text
.
├── .env.example
├── .gitignore
├── README.md
├── backend/
│   ├── cli_split.py                # Standalone CLI stem splitter
│   ├── requirements.txt
│   ├── app/
│   │   ├── __init__.py
│   │   ├── config.py               # .env loading & CUDA/MPS/CPU device selection
│   │   ├── models.py               # Pydantic schemas for jobs, segments, overlaps
│   │   ├── diarization.py          # pyannote/speaker-diarization-community-1 wrapper
│   │   ├── audio_processor.py      # Zero-drift decoding, slicing, fades, MP3 export
│   │   ├── job_manager.py          # Async background worker, renaming & ZIP packaging
│   │   └── main.py                 # FastAPI app & REST endpoints
│   └── tests/
│       ├── test_audio_processor.py
│       └── test_api.py
└── frontend/
    ├── index.html
    ├── package.json
    ├── tailwind.config.js
    ├── tsconfig.json
    ├── vite.config.ts              # Proxies /api -> http://127.0.0.1:8000
    └── src/
        ├── App.tsx
        ├── api.ts
        ├── types.ts
        ├── utils.ts
        └── components/
            ├── UploadPanel.tsx
            ├── ProcessingStatusView.tsx
            ├── WaveformTrackRow.tsx
            └── StudioView.tsx
```

---

## Prerequisites & Setup

### 1. Install FFmpeg

FFmpeg (`ffmpeg` and `ffprobe`) is required for decoding `.mp3`/`.m4a` files and exporting 192 kbps `.mp3` speaker stems.

- **Windows (winget)**:
  ```powershell
  winget install Gyan.FFmpeg
  ```
  *(Restart your terminal after installation so `ffmpeg` and `ffprobe` are on `PATH`.)*
- **macOS (Homebrew)**:
  ```bash
  brew install ffmpeg
  ```
- **Ubuntu / Debian**:
  ```bash
  sudo apt update && sudo apt install -y ffmpeg
  ```

Verify FFmpeg is available:
```bash
ffmpeg -version
```

### 2. Configure Your Hugging Face Token

VoiceStem uses [`pyannote/speaker-diarization-community-1`](https://huggingface.co/pyannote/speaker-diarization-community-1).

1. Create a Hugging Face access token (Read permission) at [huggingface.co/settings/tokens](https://huggingface.co/settings/tokens).
2. Visit [huggingface.co/pyannote/speaker-diarization-community-1](https://huggingface.co/pyannote/speaker-diarization-community-1) and accept the model license conditions.
3. Copy `.env.example` to `.env` in the repository root (or `backend/.env`) and add your token:
   ```bash
   cp .env.example .env
   ```
   Edit `.env`:
   ```env
   HF_TOKEN=hf_your_actual_token_here
   VOICESTEM_DEVICE=auto
   ```

---

## Running Locally

### Backend (FastAPI + Uvicorn)

```bash
cd backend
python -m venv .venv
```

Activate the virtual environment:
- **Windows (PowerShell)**: `.\.venv\Scripts\Activate.ps1`
- **macOS / Linux**: `source .venv/bin/activate`

Install Python dependencies and start the server:
```bash
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

> **GPU Acceleration**: If PyTorch detects CUDA (`nvidia`) or Apple Silicon (`mps`), VoiceStem uses it automatically; otherwise it falls back to `cpu`.

### Frontend (React + Vite)

In a second terminal:
```bash
cd frontend
npm install
npm run dev
```

Open [http://localhost:5173](http://localhost:5173) in your browser. Vite proxies `/api/*` requests directly to `http://127.0.0.1:8000`.

---

## Standalone CLI Usage

Split any recording directly from the terminal without starting the web server:

```bash
cd backend
python cli_split.py path/to/conversation.mp3 --speakers 3
```

Optional flags:
- `--speakers N`: Lock exact number of speakers.
- `--min-speakers 2 --max-speakers 6`: Bounds for auto-detection.
- `--merge-gap-ms 250`: Merge intra-speaker pauses shorter than 250 ms.
- `--padding-ms 30`: Safety buffer added around speech boundaries.
- `--fade-ms 15`: Cosine fade-in / fade-out length at slice edges.
- `--output-dir ./my_stems`: Custom output directory.
- `--device auto|cuda|mps|cpu`: Override compute device.

---

## API Reference

- `GET /api/health` — Returns backend status, detected PyTorch device, and `HF_TOKEN` readiness.
- `POST /api/upload` — Accepts multipart form (`file`, optional `num_speakers`, `min_speakers`, `max_speakers`, `merge_gap_ms`); returns `job_id` immediately.
- `GET /api/jobs/{job_id}` — Returns job status (`queued`, `diarizing`, `splitting`, `exporting`, `completed`, `failed`), progress %, speaker metadata, timestamp segments, overlaps, and download URLs.
- `PATCH /api/jobs/{job_id}/speakers` — Updates speaker display names (`{"names": {"speaker_1": "Host"}}`) and updates exported filenames.
- `GET /api/jobs/{job_id}/download/{speaker_id}` — Downloads an individual 192 kbps MP3 speaker stem.
- `GET /api/jobs/{job_id}/download-all` — Downloads a `.zip` archive containing all separated MP3s and `diarization_timestamps.json`.

---

## Running Tests

```bash
cd backend
python -m pytest -v tests
```

```bash
cd frontend
npm run build
```
