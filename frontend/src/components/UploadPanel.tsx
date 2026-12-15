import React, { useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  FileAudio,
  Layers,
  Mic2,
  Pause,
  Play,
  ShieldCheck,
  Sliders,
  Sparkles,
  UploadCloud,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import type { OverlapMode, UploadOptions } from '../types';
import { formatClockTime, formatFileSize } from '../utils';

interface UploadPanelProps {
  onSubmit: (options: UploadOptions) => Promise<void>;
  isSubmitting: boolean;
  errorMessage: string | null;
}

const ACCEPTED_EXTENSIONS = [
  '.mp3',
  '.wav',
  '.m4a',
  '.flac',
  '.ogg',
  '.mpeg',
  '.mpg',
  '.mp4',
  '.aac',
  '.opus',
  '.webm',
];

interface PresetOption {
  id: string;
  label: string;
  desc: string;
  speakerMode: 'auto' | 'exact';
  exactSpeakers: number;
  minSpeakers: number;
  maxSpeakers: number;
  mergeGapMs: number;
}

const PRESETS: PresetOption[] = [
  {
    id: 'podcast-duo',
    label: 'Podcast Duo',
    desc: '2 speakers • 250ms merge',
    speakerMode: 'exact',
    exactSpeakers: 2,
    minSpeakers: 2,
    maxSpeakers: 6,
    mergeGapMs: 250,
  },
  {
    id: 'roundtable',
    label: 'Roundtable (3)',
    desc: '3 speakers • 250ms merge',
    speakerMode: 'exact',
    exactSpeakers: 3,
    minSpeakers: 2,
    maxSpeakers: 6,
    mergeGapMs: 250,
  },
  {
    id: 'auto-panel',
    label: 'Panel / Meeting',
    desc: 'Auto 2–6 • 300ms merge',
    speakerMode: 'auto',
    exactSpeakers: 3,
    minSpeakers: 2,
    maxSpeakers: 6,
    mergeGapMs: 300,
  },
  {
    id: 'rapid-banter',
    label: 'Rapid Banter',
    desc: 'Auto 2–6 • 100ms tight cuts',
    speakerMode: 'auto',
    exactSpeakers: 3,
    minSpeakers: 2,
    maxSpeakers: 6,
    mergeGapMs: 100,
  },
];

export const UploadPanel: React.FC<UploadPanelProps> = ({
  onSubmit,
  isSubmitting,
  errorMessage,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewDuration, setPreviewDuration] = useState<number | null>(null);
  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false);

  const [isDragging, setIsDragging] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const [activePreset, setActivePreset] = useState<string>('auto-panel');
  const [speakerMode, setSpeakerMode] = useState<'auto' | 'exact'>('auto');
  const [exactSpeakers, setExactSpeakers] = useState<number>(3);
  const [minSpeakers, setMinSpeakers] = useState<number>(2);
  const [maxSpeakers, setMaxSpeakers] = useState<number>(6);
  const [mergeGapMs, setMergeGapMs] = useState<number>(250);
  const [overlapMode, setOverlapMode] = useState<OverlapMode>('exclusive');

  useEffect(() => {
    if (!selectedFile) {
      setPreviewUrl(null);
      setPreviewDuration(null);
      setIsPreviewPlaying(false);
      return;
    }
    const url = URL.createObjectURL(selectedFile);
    setPreviewUrl(url);
    setPreviewDuration(null);
    setIsPreviewPlaying(false);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [selectedFile]);

  const validateAndSelectFile = (file: File | undefined) => {
    if (!file) return;
    const dotIdx = file.name.lastIndexOf('.');
    const ext = dotIdx >= 0 ? file.name.slice(dotIdx).toLowerCase() : '';
    if (!ACCEPTED_EXTENSIONS.includes(ext)) {
      setLocalError(
        `Unsupported format "${ext || 'unknown'}". Supported formats: MP3, WAV, M4A, FLAC, OGG, MPEG, MP4, AAC, OPUS, WEBM.`,
      );
      return;
    }
    setLocalError(null);
    setSelectedFile(file);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    validateAndSelectFile(e.dataTransfer.files?.[0]);
  };

  const applyPreset = (preset: PresetOption) => {
    setActivePreset(preset.id);
    setSpeakerMode(preset.speakerMode);
    setExactSpeakers(preset.exactSpeakers);
    setMinSpeakers(preset.minSpeakers);
    setMaxSpeakers(preset.maxSpeakers);
    setMergeGapMs(preset.mergeGapMs);
  };

  const togglePreviewPlay = (e: React.MouseEvent) => {
    e.stopPropagation();
    const audio = previewAudioRef.current;
    if (!audio) return;
    if (isPreviewPlaying) {
      audio.pause();
      setIsPreviewPlaying(false);
    } else {
      void audio.play();
      setIsPreviewPlaying(true);
    }
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      setLocalError('Please choose an audio recording first.');
      return;
    }
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      setIsPreviewPlaying(false);
    }
    setLocalError(null);
    await onSubmit({
      file: selectedFile,
      speakerMode,
      exactSpeakers,
      minSpeakers,
      maxSpeakers,
      mergeGapMs,
      overlapMode,
    });
  };

  const activeError = localError || errorMessage;
  const fileExt = selectedFile
    ? selectedFile.name.slice(selectedFile.name.lastIndexOf('.') + 1).toUpperCase()
    : '';

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {/* Creative Hero Intro */}
      <div className="text-center">
        <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3.5 py-1 text-xs font-medium text-indigo-300">
          <Wand2 className="h-3.5 w-3.5" />
          <span>Sample-Accurate AI Speaker Isolation</span>
        </div>
        <h2 className="font-display text-2xl font-bold tracking-tight text-white sm:text-4xl">
          Split any conversation into{' '}
          <span className="bg-gradient-to-r from-indigo-400 via-violet-400 to-emerald-400 bg-clip-text text-transparent">
            zero-drift speaker stems
          </span>
        </h2>
        <p className="mx-auto mt-2 max-w-2xl text-sm text-slate-400">
          Every exported track preserves the exact millisecond length and natural silence of your
          original recording—ready to drop straight into Premiere, Resolve, Logic, or Audacity.
        </p>
      </div>

      <form
        onSubmit={handleFormSubmit}
        className="relative overflow-hidden rounded-2xl border border-studio-border bg-studio-panel/90 p-6 shadow-2xl shadow-black/50 backdrop-blur-sm sm:p-8"
      >
        {/* Subtle decorative corner glow */}
        <div className="pointer-events-none absolute -right-24 -top-24 h-56 w-56 rounded-full bg-indigo-500/10 blur-3xl" />

        {/* Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className={`group relative flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition-all ${
            isDragging
              ? 'scale-[1.01] border-indigo-400 bg-indigo-500/10 shadow-lg shadow-indigo-500/10'
              : selectedFile
                ? 'border-emerald-500/50 bg-emerald-500/5 hover:border-emerald-400/70'
                : 'border-studio-border bg-studio-surface/40 hover:border-indigo-500/60 hover:bg-studio-surface/70'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".mp3,.wav,.m4a,.flac,.ogg,.mpeg,.mpg,.mp4,.aac,.opus,.webm,audio/*,video/mpeg,video/mp4"
            className="hidden"
            onChange={(e) => validateAndSelectFile(e.target.files?.[0])}
          />

          {previewUrl && (
            <audio
              ref={previewAudioRef}
              src={previewUrl}
              onLoadedMetadata={(e) => setPreviewDuration(e.currentTarget.duration)}
              onEnded={() => setIsPreviewPlaying(false)}
              className="hidden"
            />
          )}

          {selectedFile ? (
            <div className="flex w-full max-w-lg items-center justify-between gap-4 rounded-xl border border-emerald-500/30 bg-studio-bg/90 px-4 py-3.5 text-left shadow-lg">
              <div className="flex min-w-0 items-center gap-3.5">
                <button
                  type="button"
                  onClick={togglePreviewPlay}
                  title={isPreviewPlaying ? 'Pause preview' : 'Preview uploaded audio'}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30 transition hover:bg-emerald-500/25"
                >
                  {isPreviewPlaying ? (
                    <Pause className="h-5 w-5" />
                  ) : (
                    <Play className="h-5 w-5 translate-x-0.5" />
                  )}
                </button>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="truncate text-sm font-semibold text-slate-100">
                      {selectedFile.name}
                    </p>
                    <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
                      {fileExt}
                    </span>
                  </div>
                  <p className="mt-0.5 flex items-center gap-2 font-mono text-xs text-slate-400">
                    <span>{formatFileSize(selectedFile.size)}</span>
                    {previewDuration !== null && (
                      <>
                        <span>•</span>
                        <span className="text-emerald-300">
                          {formatClockTime(previewDuration, true)}
                        </span>
                      </>
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedFile(null);
                  if (fileInputRef.current) fileInputRef.current.value = '';
                }}
                aria-label="Remove selected file"
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <>
              <div className="mb-4 flex items-center gap-3">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500/20 to-violet-500/20 text-indigo-400 ring-1 ring-indigo-500/30 transition group-hover:scale-105">
                  <UploadCloud className="h-7 w-7" />
                </div>
              </div>
              <p className="text-base font-semibold text-slate-100">
                Drop your multi-speaker audio here, or{' '}
                <span className="text-indigo-400 underline decoration-indigo-400/50 underline-offset-4">
                  browse files
                </span>
              </p>
              <p className="mt-1.5 text-xs text-slate-400">
                MP3, WAV, M4A, MPEG, MP4, FLAC, OGG • Native sample rate &amp; stereo channels preserved
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {['MP3', 'MPEG', 'WAV', 'M4A', 'MP4', 'FLAC'].map((fmt) => (
                  <span
                    key={fmt}
                    className="inline-flex items-center gap-1 rounded-md border border-studio-border bg-studio-bg/70 px-2 py-0.5 font-mono text-[10px] text-slate-400"
                  >
                    <FileAudio className="h-3 w-3 text-indigo-400/80" />
                    {fmt}
                  </span>
                ))}
              </div>
            </>
          )}
        </div>

        {/* Quick Studio Presets */}
        <div className="mt-6">
          <p className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
            Session Presets
          </p>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyPreset(preset)}
                className={`rounded-xl border px-3 py-2.5 text-left transition ${
                  activePreset === preset.id
                    ? 'border-indigo-400/70 bg-indigo-500/15 shadow-sm shadow-indigo-500/10'
                    : 'border-studio-border bg-studio-surface/50 hover:border-slate-600 hover:bg-studio-surface'
                }`}
              >
                <p className="text-xs font-semibold text-slate-100">{preset.label}</p>
                <p className="mt-0.5 text-[11px] text-slate-400">{preset.desc}</p>
              </button>
            ))}
          </div>
        </div>

        {/* Controls Grid */}
        <div className="mt-5 grid gap-5 sm:grid-cols-2">
          {/* Speaker Count Selector */}
          <div className="rounded-xl border border-studio-border bg-studio-surface/60 p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-medium text-slate-200">
                <Users className="h-4 w-4 text-indigo-400" />
                <span>Speaker Detection</span>
              </div>
              <div className="inline-flex rounded-lg border border-studio-border bg-studio-bg p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setSpeakerMode('auto');
                    setActivePreset('custom');
                  }}
                  className={`rounded-md px-2.5 py-1 font-medium transition ${
                    speakerMode === 'auto'
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Auto-detect
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSpeakerMode('exact');
                    setActivePreset('custom');
                  }}
                  className={`rounded-md px-2.5 py-1 font-medium transition ${
                    speakerMode === 'exact'
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Exact
                </button>
              </div>
            </div>

            {speakerMode === 'exact' ? (
              <div>
                <p className="mb-2.5 text-xs text-slate-400">
                  Lock AI clustering to an exact speaker count:
                </p>
                <div className="grid grid-cols-5 gap-2">
                  {[2, 3, 4, 5, 6].map((count) => (
                    <button
                      key={count}
                      type="button"
                      onClick={() => {
                        setExactSpeakers(count);
                        setActivePreset('custom');
                      }}
                      className={`rounded-lg border py-2 text-sm font-semibold transition ${
                        exactSpeakers === count
                          ? 'border-indigo-400 bg-indigo-500/20 text-indigo-200 shadow-sm'
                          : 'border-studio-border bg-studio-bg/70 text-slate-400 hover:border-slate-600 hover:text-slate-200'
                      }`}
                    >
                      {count}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-slate-400">
                  Estimate speakers dynamically within range:
                </p>
                <div className="flex items-center gap-3">
                  <label className="flex flex-1 items-center justify-between rounded-lg border border-studio-border bg-studio-bg/70 px-3 py-2 text-xs">
                    <span className="text-slate-400">Min</span>
                    <select
                      value={minSpeakers}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setMinSpeakers(val);
                        if (val > maxSpeakers) setMaxSpeakers(val);
                        setActivePreset('custom');
                      }}
                      className="bg-transparent font-semibold text-slate-100 focus:outline-none"
                    >
                      {[1, 2, 3, 4, 5].map((n) => (
                        <option key={n} value={n} className="bg-studio-panel">
                          {n}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-1 items-center justify-between rounded-lg border border-studio-border bg-studio-bg/70 px-3 py-2 text-xs">
                    <span className="text-slate-400">Max</span>
                    <select
                      value={maxSpeakers}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setMaxSpeakers(val);
                        if (val < minSpeakers) setMinSpeakers(val);
                        setActivePreset('custom');
                      }}
                      className="bg-transparent font-semibold text-slate-100 focus:outline-none"
                    >
                      {[2, 3, 4, 5, 6, 8, 10].map((n) => (
                        <option key={n} value={n} className="bg-studio-panel">
                          {n}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <p className="text-[11px] leading-snug text-indigo-300/80">
                  Tip: For a 2-person interview, picking <strong>Exact → 2</strong> prevents one
                  voice from splitting into an extra speaker.
                </p>
              </div>
            )}
          </div>

          {/* Merge Short Pauses Slider */}
          <div className="rounded-xl border border-studio-border bg-studio-surface/60 p-4">
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-medium text-slate-200">
                <Sliders className="h-4 w-4 text-indigo-400" />
                <span>Merge Short Pauses</span>
              </div>
              <span className="rounded-md bg-indigo-500/15 px-2 py-0.5 font-mono text-xs font-semibold text-indigo-300">
                {mergeGapMs} ms
              </span>
            </div>
            <p className="mb-3 text-xs text-slate-400">
              Bridges natural breaths within a speaker&apos;s turn to eliminate choppy cuts.
            </p>
            <input
              type="range"
              min={0}
              max={1000}
              step={50}
              value={mergeGapMs}
              onChange={(e) => {
                setMergeGapMs(Number(e.target.value));
                setActivePreset('custom');
              }}
              className="studio-slider w-full"
            />
            <div className="mt-2.5 flex items-center justify-center gap-1.5 rounded-lg border border-studio-border/80 bg-studio-bg/70 px-3 py-1.5 font-mono text-[10px] text-slate-400">
              <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-indigo-300">Speech</span>
              <span className="text-slate-500">── {mergeGapMs}ms bridged ──</span>
              <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-indigo-300">Speech</span>
            </div>
          </div>
        </div>

        {/* Overlap Handling Selector */}
        <div className="mt-5 rounded-xl border border-studio-border bg-studio-surface/60 p-4">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-200">
              <Layers className="h-4 w-4 text-amber-400" />
              <span>Overlap &amp; Crosstalk Handling</span>
            </div>
            <span className="text-xs text-slate-400">
              Prevents both speakers&apos; voices from bleeding into one track
            </span>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-3">
            {[
              {
                id: 'exclusive' as OverlapMode,
                title: 'Clean Isolation',
                badge: 'Recommended',
                desc: 'Assigns every moment to 1 dominant speaker so voices never double.',
              },
              {
                id: 'duck' as OverlapMode,
                title: 'Smart Duck (-12 dB)',
                badge: 'Balanced',
                desc: 'Keeps interruptions audible while ducking the secondary speaker.',
              },
              {
                id: 'preserve' as OverlapMode,
                title: 'Keep Both Full',
                badge: 'Raw',
                desc: 'Retains full overlapping audio on every active track.',
              },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setOverlapMode(opt.id)}
                className={`rounded-xl border p-3 text-left transition ${
                  overlapMode === opt.id
                    ? 'border-indigo-400/70 bg-indigo-500/15 shadow-sm'
                    : 'border-studio-border bg-studio-bg/60 hover:border-slate-600'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-100">{opt.title}</span>
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300">
                    {opt.badge}
                  </span>
                </div>
                <p className="mt-1 text-[11px] leading-snug text-slate-400">{opt.desc}</p>
              </button>
            ))}
          </div>
        </div>

        {activeError && (
          <div className="mt-5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
            {activeError}
          </div>
        )}

        <div className="mt-6 flex flex-col items-center justify-between gap-4 border-t border-studio-border pt-6 sm:flex-row">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <AudioLines className="h-4 w-4 text-emerald-400" />
            <span>30ms boundary padding • 15ms cosine fades • 192 kbps MP3</span>
          </div>
          <button
            type="submit"
            disabled={!selectedFile || isSubmitting}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-600/25 transition hover:from-indigo-500 hover:to-violet-500 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
          >
            <Sparkles className="h-4 w-4" />
            <span>{isSubmitting ? 'Uploading Audio...' : 'Split Into Speaker Stems'}</span>
          </button>
        </div>
      </form>

      {/* Studio Capability Highlights */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-studio-border/70 bg-studio-panel/60 p-4">
          <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-emerald-300">
            <ShieldCheck className="h-4 w-4" />
            <span>Zero-Drift Timeline</span>
          </div>
          <p className="text-xs leading-relaxed text-slate-400">
            Every stem allocates an exact <code className="font-mono text-slate-300">zeros</code>{' '}
            buffer matching your original sample count, verified via{' '}
            <code className="font-mono text-slate-300">ffprobe</code>.
          </p>
        </div>
        <div className="rounded-xl border border-studio-border/70 bg-studio-panel/60 p-4">
          <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-indigo-300">
            <Mic2 className="h-4 w-4" />
            <span>Click-Free Transitions</span>
          </div>
          <p className="text-xs leading-relaxed text-slate-400">
            30 ms speech padding protects quiet consonants and 2s interjections, smoothed with 15 ms
            raised-cosine edge fades.
          </p>
        </div>
        <div className="rounded-xl border border-studio-border/70 bg-studio-panel/60 p-4">
          <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-amber-300">
            <Layers className="h-4 w-4" />
            <span>Overlap-Aware Export</span>
          </div>
          <p className="text-xs leading-relaxed text-slate-400">
            Crosstalk is preserved cleanly on each active speaker&apos;s track and flagged in{' '}
            <code className="font-mono text-slate-300">diarization_timestamps.json</code>.
          </p>
        </div>
      </div>
    </div>
  );
};
