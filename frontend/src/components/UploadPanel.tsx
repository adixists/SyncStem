import React, { useRef, useState } from 'react';
import { AudioLines, FileAudio, Sliders, Sparkles, UploadCloud, Users, X } from 'lucide-react';
import type { UploadOptions } from '../types';
import { formatFileSize } from '../utils';

interface UploadPanelProps {
  onSubmit: (options: UploadOptions) => Promise<void>;
  isSubmitting: boolean;
  errorMessage: string | null;
}

const ACCEPTED_EXTENSIONS = ['.mp3', '.wav', '.m4a', '.flac', '.ogg'];

export const UploadPanel: React.FC<UploadPanelProps> = ({
  onSubmit,
  isSubmitting,
  errorMessage,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const [speakerMode, setSpeakerMode] = useState<'auto' | 'exact'>('auto');
  const [exactSpeakers, setExactSpeakers] = useState<number>(3);
  const [minSpeakers, setMinSpeakers] = useState<number>(2);
  const [maxSpeakers, setMaxSpeakers] = useState<number>(6);
  const [mergeGapMs, setMergeGapMs] = useState<number>(250);

  const validateAndSelectFile = (file: File | undefined) => {
    if (!file) return;
    const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
    if (!ACCEPTED_EXTENSIONS.includes(ext)) {
      setLocalError(
        `Unsupported format "${ext || 'unknown'}". Please select an MP3, WAV, M4A, FLAC, or OGG file.`,
      );
      return;
    }
    setLocalError(null);
    setSelectedFile(file);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    validateAndSelectFile(file);
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      setLocalError('Please choose an audio recording first.');
      return;
    }
    setLocalError(null);
    await onSubmit({
      file: selectedFile,
      speakerMode,
      exactSpeakers,
      minSpeakers,
      maxSpeakers,
      mergeGapMs,
    });
  };

  const activeError = localError || errorMessage;

  return (
    <form onSubmit={handleFormSubmit} className="mx-auto max-w-3xl space-y-6">
      <div className="rounded-2xl border border-studio-border bg-studio-panel/90 p-6 shadow-2xl shadow-black/40 sm:p-8">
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
              ? 'border-indigo-400 bg-indigo-500/10'
              : selectedFile
                ? 'border-emerald-500/50 bg-emerald-500/5 hover:border-emerald-400/70'
                : 'border-studio-border bg-studio-surface/50 hover:border-indigo-500/60 hover:bg-studio-surface'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".mp3,.wav,.m4a,.flac,.ogg,audio/*"
            className="hidden"
            onChange={(e) => validateAndSelectFile(e.target.files?.[0])}
          />

          {selectedFile ? (
            <div className="flex w-full max-w-md items-center justify-between gap-4 rounded-xl border border-emerald-500/30 bg-studio-bg/80 px-4 py-3 text-left">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
                  <FileAudio className="h-6 w-6" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-slate-100">{selectedFile.name}</p>
                  <p className="text-xs text-slate-400">{formatFileSize(selectedFile.size)}</p>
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
              <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-500/15 text-indigo-400 ring-1 ring-indigo-500/30 transition group-hover:scale-105">
                <UploadCloud className="h-7 w-7" />
              </div>
              <p className="text-base font-medium text-slate-100">
                Drop your multi-speaker recording here, or{' '}
                <span className="text-indigo-400 underline decoration-indigo-400/50 underline-offset-4">
                  browse files
                </span>
              </p>
              <p className="mt-1.5 text-xs text-slate-400">
                Supports MP3, WAV, M4A, FLAC, and OGG — preserves exact millisecond duration
              </p>
            </>
          )}
        </div>

        {/* Controls Grid */}
        <div className="mt-7 grid gap-6 sm:grid-cols-2">
          {/* Speaker Count Selector */}
          <div className="rounded-xl border border-studio-border bg-studio-surface/60 p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-medium text-slate-200">
                <Users className="h-4 w-4 text-indigo-400" />
                <span>Speaker Count</span>
              </div>
              <div className="inline-flex rounded-lg border border-studio-border bg-studio-bg p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setSpeakerMode('auto')}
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
                  onClick={() => setSpeakerMode('exact')}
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
                  Lock diarization to an exact number of speakers:
                </p>
                <div className="grid grid-cols-5 gap-2">
                  {[2, 3, 4, 5, 6].map((count) => (
                    <button
                      key={count}
                      type="button"
                      onClick={() => setExactSpeakers(count)}
                      className={`rounded-lg border py-2 text-sm font-semibold transition ${
                        exactSpeakers === count
                          ? 'border-indigo-400 bg-indigo-500/20 text-indigo-200'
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
                  Automatically estimate speakers within range:
                </p>
                <div className="flex items-center gap-3">
                  <label className="flex flex-1 items-center justify-between rounded-lg border border-studio-border bg-studio-bg/70 px-3 py-1.5 text-xs">
                    <span className="text-slate-400">Min</span>
                    <select
                      value={minSpeakers}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setMinSpeakers(val);
                        if (val > maxSpeakers) setMaxSpeakers(val);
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
                  <label className="flex flex-1 items-center justify-between rounded-lg border border-studio-border bg-studio-bg/70 px-3 py-1.5 text-xs">
                    <span className="text-slate-400">Max</span>
                    <select
                      value={maxSpeakers}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setMaxSpeakers(val);
                        if (val < minSpeakers) setMinSpeakers(val);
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
              Bridges natural micro-pauses within a speaker&apos;s turn to prevent choppy cuts.
            </p>
            <input
              type="range"
              min={0}
              max={1000}
              step={50}
              value={mergeGapMs}
              onChange={(e) => setMergeGapMs(Number(e.target.value))}
              className="studio-slider w-full"
            />
            <div className="mt-1.5 flex justify-between font-mono text-[10px] text-slate-500">
              <span>0 ms (Strict)</span>
              <span>250 ms (Default)</span>
              <span>1000 ms</span>
            </div>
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
            <span>30ms speech padding &amp; 15ms cosine de-click fades enabled</span>
          </div>
          <button
            type="submit"
            disabled={!selectedFile || isSubmitting}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-600/25 transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
          >
            <Sparkles className="h-4 w-4" />
            <span>{isSubmitting ? 'Uploading...' : 'Split Into Speaker Stems'}</span>
          </button>
        </div>
      </div>
    </form>
  );
};
