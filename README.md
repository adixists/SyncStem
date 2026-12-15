<div align="center">

# 🎙️ VoiceStem Studio (`SyncStem`)

**Zero-Drift, Sample-Locked Multi-Speaker Audio Stem Splitter**

Split podcasts, interviews, meetings, and roundtable recordings into **individual, millisecond-synchronized speaker tracks**—preserving exact original duration and pure silence gaps for effortless drop-in editing in any DAW or NLE.

![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB?style=flat-square&logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-Async%20Pipeline-009688?style=flat-square&logo=fastapi&logoColor=white)
![React](https://img.shields.io/badge/React-18%20%2B%20TypeScript-61DAFB?style=flat-square&logo=react&logoColor=black)
![pyannote](https://img.shields.io/badge/pyannote.audio-Community--1-FFD21E?style=flat-square&logo=huggingface&logoColor=black)
![WaveSurfer](https://img.shields.io/badge/WaveSurfer.js-Multi--Track%20Sync-6366F1?style=flat-square)
![FFmpeg](https://img.shields.io/badge/FFmpeg-192%20kbps%20MP3-007808?style=flat-square&logo=ffmpeg&logoColor=white)

</div>

---

## ✨ Why VoiceStem?

Suppose you record a **15:00.000** conversation with 3 speakers:

```text
Input Mix (15:00.000)   ──▶  [Host + Guest A + Guest B + crosstalk + pauses]
                                     │
                 ┌───────────────────┼───────────────────┐
                 ▼                   ▼                   ▼
speaker_1.mp3 (15:00.000)   speaker_2.mp3 (15:00.000)   speaker_3.mp3 (15:00.000)
[Host only + pure silence]  [Guest A + pure silence]    [Guest B + pure silence]
```

Every stem shares the **exact same total sample count and millisecond duration** as the original file. Drag all tracks onto parallel timeline lanes in **Premiere Pro, DaVinci Resolve, Final Cut, Logic Pro, or Audacity** and everything stays 100% locked in sync—zero drift, zero clipped words, zero clicks.

---

## 🎛️ Studio Capabilities

| Layer | Feature |
| :--- | :--- |
| **Upload & Presets** | Drag-and-drop `.mp3`, `.wav`, `.m4a`, `.flac`, `.ogg` with instant **client-side duration detection & audio preview**, quick session presets (*Podcast Duo*, *Roundtable (3)*, *Panel*, *Rapid Banter*), Auto vs. Exact (2–6) speaker control, and a visual **Merge Short Pauses** (`0–1000 ms`) slider. |
| **Live Progress** | Real-time 4-stage pipeline tracker (*Decoding → AI Speaker Detection → Generating Time-Aligned Tracks → Exporting MP3s*) with animated spectral equalizer and elapsed timer. |
| **Multi-Track DAW Studio** | Synchronized `wavesurfer.js` waveforms, interactive **Conversation Minimap** with overlap markers, **Live Speaking Indicator** pulse per track, **Mute / Solo / Volume slider**, **Next Turn** jump button, `0.75x–2x` playback speed, talk-time distribution bar, inline speaker renaming (updates exported filenames!), filterable timestamp log, and one-click `.ZIP` bundle download. |
| **Standalone CLI** | Split recordings headlessly via `python cli_split.py input.mp3 --speakers 3` using the exact same splitting engine. |

### Studio Keyboard Shortcuts
- **`Space`** — Master Play / Pause across all tracks
- **`←` / `→`** — Rewind / Forward `5s` in sync

---

## 🧠 Zero-Drift Splitting Pipeline

```mermaid
flowchart LR
    A["Input Audio<br/>(MP3 / WAV / M4A / FLAC)"] --> B["Step A: Native Decode<br/>float32 (N × C) @ native SR"]
    A --> C["Step B: 16 kHz Mono WAV<br/>Strictly for Diarization"]
    C --> D["Step C: pyannote/speaker-diarization-community-1<br/>Auto CUDA / MPS / CPU"]
    D --> E["Step D: Post-Process<br/>Merge < merge_gap_ms + 30ms pad + overlap flags"]
    B --> F["Steps E & F: Sample-Locked Synthesis<br/>np.zeros_like + 15ms cosine fade-in/out"]
    E --> F
    F --> G["Step G: 192 kbps MP3 Export<br/>libmp3lame + ffprobe duration verification"]
```

1. **Native Preservation**: Audio is decoded into `float32` NumPy arrays at its original sample rate and channel count (`N × C`).
2. **Boundary Protection**: Intra-speaker pauses shorter than `merge_gap_ms` (default `250 ms`) are bridged, and `30 ms` safety padding protects quiet consonants and brief `2–3 s` interjections.
3. **De-Click Smoothing**: Every voiced slice receives a `15 ms` raised-cosine (`0.5 * (1 - cos(πt))`) fade-in and fade-out at speech boundaries.
4. **Crosstalk Retention**: Overlapping speech is preserved cleanly on every active speaker's stem and recorded in `diarization_timestamps.json`.

---

## 📁 Project Layout

```text
.
├── .env.example
├── .gitignore
├── README.md
├── backend/
│   ├── cli_split.py                # Standalone CLI stem splitter
│   ├── requirements.txt
│   ├── app/
│   │   ├── config.py               # .env configuration & CUDA/MPS/CPU auto-detection
│   │   ├── models.py               # Pydantic schemas (jobs, segments, overlaps)
│   │   ├── diarization.py          # pyannote/speaker-diarization-community-1 wrapper
│   │   ├── audio_processor.py      # Zero-drift decoding, slicing, cosine fades, MP3 verify
│   │   ├── job_manager.py          # Async worker, speaker renaming, ZIP packaging
│   │   └── main.py                 # FastAPI server & REST endpoints
│   └── tests/
│       ├── test_audio_processor.py
│       └── test_api.py
└── frontend/
    ├── index.html
    ├── package.json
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

## 🚀 Quickstart

### 1. Install FFmpeg

FFmpeg (`ffmpeg` + `ffprobe`) handles audio decoding and 192 kbps `libmp3lame` MP3 encoding.

- **Windows (`winget`)**:
  ```powershell
  winget install -e --id Gyan.FFmpeg
  ```
- **macOS (`Homebrew`)**:
  ```bash
  brew install ffmpeg
  ```
- **Ubuntu / Debian**:
  ```bash
  sudo apt update && sudo apt install -y ffmpeg
  ```

### 2. Configure Your Hugging Face Token

1. Create a **Read** token at [huggingface.co/settings/tokens](https://huggingface.co/settings/tokens).
2. Accept the model conditions at [huggingface.co/pyannote/speaker-diarization-community-1](https://huggingface.co/pyannote/speaker-diarization-community-1).
3. Copy `.env.example` to `.env` and add your token:
   ```env
   HF_TOKEN=hf_your_actual_token_here
   VOICESTEM_DEVICE=auto
   ```

### 3. Start the Backend (`FastAPI`)

```bash
cd backend
python -m venv .venv
```

Activate the virtual environment:
- **Windows (PowerShell)**: `.\.venv\Scripts\Activate.ps1`
- **macOS / Linux**: `source .venv/bin/activate`

Install dependencies and run Uvicorn:
```bash
pip install -r requirements.txt
# Optional (recommended for NVIDIA GPUs): install CUDA-enabled PyTorch for 10-25x faster diarization
# pip install --force-reinstall torch==2.11.0+cu128 torchaudio==2.11.0+cu128 --index-url https://download.pytorch.org/whl/cu128
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

### 4. Start the Frontend (`React + Vite`)

```bash
cd frontend
npm install
npm run dev
```

Open **[http://localhost:5173](http://localhost:5173)** in your browser.

---

## 🖥️ Standalone CLI

Split any recording directly from the terminal:

```bash
cd backend
python cli_split.py path/to/conversation.mp3 --speakers 3
```

| Flag | Default | Description |
| :--- | :--- | :--- |
| `--speakers N` | `None` | Lock diarization to an exact number of speakers |
| `--min-speakers` / `--max-speakers` | `2` / `6` | Speaker range when auto-detecting |
| `--merge-gap-ms` | `250` | Bridge intra-speaker pauses shorter than threshold |
| `--padding-ms` | `30` | Safety buffer added around speech boundaries |
| `--fade-ms` | `15` | Raised-cosine fade-in / fade-out length |
| `--output-dir` | `./output_<stem>` | Destination folder for stems and JSON |
| `--device` | `auto` | Force `auto`, `cuda`, `mps`, or `cpu` |

---

## 🔌 REST API Reference

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Check backend readiness, PyTorch device, and `HF_TOKEN` status |
| `POST` | `/api/upload` | Upload audio + options (`num_speakers`, `min_speakers`, `max_speakers`, `merge_gap_ms`) |
| `GET` | `/api/jobs/{job_id}` | Poll stage, progress %, speaker stats, timestamp segments, overlaps, and URLs |
| `PATCH` | `/api/jobs/{job_id}/speakers` | Rename speakers (`{"names": {"speaker_1": "Host"}}`) and update download filenames |
| `GET` | `/api/jobs/{job_id}/download/{speaker_id}` | Download individual 192 kbps MP3 speaker stem |
| `GET` | `/api/jobs/{job_id}/download-all` | Download `.zip` containing all custom-named MP3s + `diarization_timestamps.json` |

---

## 🧪 Verification

```bash
# Backend unit & API tests
cd backend
.\.venv\Scripts\python.exe -m pytest -v tests

# Frontend type-check & production build
cd frontend
npm run build
```
