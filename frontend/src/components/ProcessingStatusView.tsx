import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, Cpu, Loader2, RotateCcw } from 'lucide-react';
import type { JobResponse, JobStatus } from '../types';

interface ProcessingStatusViewProps {
  job: JobResponse;
  onReset: () => void;
}

const STAGES: { key: JobStatus; label: string; subtitle: string }[] = [
  {
    key: 'queued',
    label: 'Decoding',
    subtitle: 'Reading native sample rate & channels',
  },
  {
    key: 'diarizing',
    label: 'AI Speaker Detection',
    subtitle: 'Running pyannote diarization at 16 kHz',
  },
  {
    key: 'splitting',
    label: 'Generating Time-Aligned Tracks',
    subtitle: 'Zero-drift slicing & 15ms cosine fades',
  },
  {
    key: 'exporting',
    label: 'Exporting MP3s',
    subtitle: 'Encoding 192 kbps stems & verifying length',
  },
];

const EQ_HEIGHTS = [
  38, 64, 52, 85, 70, 44, 92, 60, 48, 82, 95, 56, 42, 76, 88, 50, 68, 90, 46, 72, 60, 84, 52, 40,
];

function getStageIndex(status: JobStatus): number {
  if (status === 'completed') return STAGES.length;
  const idx = STAGES.findIndex((s) => s.key === status);
  return idx === -1 ? 0 : idx;
}

export const ProcessingStatusView: React.FC<ProcessingStatusViewProps> = ({ job, onReset }) => {
  const isFailed = job.status === 'failed';
  const activeIdx = getStageIndex(job.status);
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    const startMs = Date.parse(job.created_at) || Date.now();
    const tick = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    };
    tick();
    if (isFailed || job.status === 'completed') return;
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [isFailed, job.created_at, job.status]);

  return (
    <div className="mx-auto max-w-2xl rounded-2xl border border-studio-border bg-studio-panel/90 p-6 shadow-2xl shadow-black/50 sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-0.5 font-mono text-xs text-indigo-300">
            Job {job.job_id}
          </span>
          <h2 className="font-display mt-2 text-2xl font-bold text-slate-100">
            {isFailed ? 'Separation Failed' : 'Separating Speaker Stems'}
          </h2>
          <p className="mt-1 text-sm text-slate-400">{job.stage_message}</p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-studio-border bg-studio-surface px-3 py-1.5 font-mono text-xs text-slate-300">
            <Clock className="h-3.5 w-3.5 text-slate-400" />
            <span>{elapsedSec}s</span>
          </div>
          {job.device && (
            <div className="inline-flex items-center gap-1.5 rounded-lg border border-studio-border bg-studio-surface px-3 py-1.5 font-mono text-xs text-slate-300">
              <Cpu className="h-3.5 w-3.5 text-indigo-400" />
              <span>{job.device.toUpperCase()}</span>
            </div>
          )}
        </div>
      </div>

      {/* Animated Spectral Equalizer Visualizer */}
      {!isFailed && (
        <div className="mt-6 flex h-16 items-end justify-center gap-1.5 rounded-xl border border-studio-border/80 bg-studio-bg/80 px-4 py-3">
          {EQ_HEIGHTS.map((height, idx) => (
            <span
              key={idx}
              className="animate-eq-bar w-1.5 rounded-full bg-gradient-to-t from-indigo-500 via-violet-400 to-emerald-400"
              style={{
                height: `${height}%`,
                animationDelay: `${(idx % 8) * 0.12}s`,
              }}
            />
          ))}
        </div>
      )}

      {/* Progress Bar */}
      <div className="mt-6">
        <div className="mb-2 flex items-center justify-between text-xs">
          <span className="font-medium text-slate-300">Pipeline Progress</span>
          <span className="font-mono font-semibold text-indigo-300">{job.progress}%</span>
        </div>
        <div className="h-2.5 w-full overflow-hidden rounded-full bg-studio-surface">
          <div
            className={`h-full rounded-full transition-all duration-500 ${
              isFailed
                ? 'bg-rose-500'
                : 'bg-gradient-to-r from-indigo-500 via-violet-500 to-emerald-400'
            }`}
            style={{ width: `${Math.max(4, job.progress)}%` }}
          />
        </div>
      </div>

      {/* Stage Checklist */}
      <div className="mt-7 grid gap-3 sm:grid-cols-2">
        {STAGES.map((stage, idx) => {
          const isDone = !isFailed && idx < activeIdx;
          const isCurrent = !isFailed && idx === activeIdx;

          return (
            <div
              key={stage.key}
              className={`flex items-start gap-3 rounded-xl border p-3.5 transition ${
                isCurrent
                  ? 'border-indigo-500/60 bg-indigo-500/10 shadow-sm shadow-indigo-500/10'
                  : isDone
                    ? 'border-emerald-500/30 bg-emerald-500/5'
                    : 'border-studio-border bg-studio-surface/40 opacity-55'
              }`}
            >
              <div className="mt-0.5 shrink-0">
                {isDone ? (
                  <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                ) : isCurrent ? (
                  <Loader2 className="h-5 w-5 animate-spin text-indigo-400" />
                ) : (
                  <div className="h-5 w-5 rounded-full border-2 border-slate-600" />
                )}
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-100">{stage.label}</p>
                <p className="text-xs text-slate-400">{stage.subtitle}</p>
              </div>
            </div>
          );
        })}
      </div>

      {isFailed && (
        <div className="mt-6 rounded-xl border border-rose-500/40 bg-rose-500/10 p-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
            <div className="text-sm text-rose-200">
              <p className="font-medium">Processing Error</p>
              <p className="mt-1 whitespace-pre-wrap text-xs text-rose-200/90">
                {job.error || 'An unknown error occurred during processing.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onReset}
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-100 transition hover:bg-slate-700"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Upload Another File</span>
          </button>
        </div>
      )}
    </div>
  );
};
