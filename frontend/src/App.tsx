import React, { useEffect, useState } from 'react';
import { AlertTriangle, AudioWaveform, Cpu } from 'lucide-react';
import { fetchHealth, fetchJob, uploadAudioJob } from './api';
import { ProcessingStatusView } from './components/ProcessingStatusView';
import { StudioView } from './components/StudioView';
import { UploadPanel } from './components/UploadPanel';
import type { HealthResponse, JobResponse, UploadOptions } from './types';

export const App: React.FC = () => {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [backendOffline, setBackendOffline] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [job, setJob] = useState<JobResponse | null>(null);

  useEffect(() => {
    fetchHealth()
      .then((data) => {
        setHealth(data);
        setBackendOffline(false);
      })
      .catch(() => {
        setBackendOffline(true);
      });
  }, []);

  useEffect(() => {
    if (!jobId) return;
    let cancelled = false;
    let timerId: number | undefined;

    const poll = async () => {
      try {
        const data = await fetchJob(jobId);
        if (cancelled) return;
        setJob(data);
        if (data.status !== 'completed' && data.status !== 'failed') {
          timerId = window.setTimeout(poll, 750);
        }
      } catch (err) {
        if (!cancelled) {
          setUploadError(err instanceof Error ? err.message : 'Lost connection to backend.');
        }
      }
    };

    void poll();

    return () => {
      cancelled = true;
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, [jobId]);

  const handleUploadSubmit = async (options: UploadOptions) => {
    setIsSubmitting(true);
    setUploadError(null);
    try {
      const { job_id } = await uploadAudioJob(options);
      setJob(null);
      setJobId(job_id);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to upload audio.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReset = () => {
    setJobId(null);
    setJob(null);
    setUploadError(null);
  };

  return (
    <div className="min-h-screen bg-studio-bg text-slate-100">
      {/* Subtle Studio Background Gradient */}
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top,_rgba(79,70,229,0.12),_transparent_55%)]" />

      <div className="relative mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
        {/* Header */}
        <header className="mb-8 flex flex-col items-start justify-between gap-4 border-b border-studio-border/80 pb-6 sm:flex-row sm:items-center">
          <div className="flex items-center gap-3.5">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-lg shadow-indigo-600/30">
              <AudioWaveform className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-white sm:text-2xl">
                VoiceStem
              </h1>
              <p className="text-xs text-slate-400 sm:text-sm">
                Zero-drift multi-speaker audio stem splitter • sample-locked timeline sync
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {health && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-studio-border bg-studio-panel px-3 py-1 font-mono text-xs text-slate-300">
                <Cpu className="h-3.5 w-3.5 text-emerald-400" />
                <span>PyTorch: {health.device.toUpperCase()}</span>
              </span>
            )}
          </div>
        </header>

        {/* Environment Diagnostics Banner */}
        {backendOffline && (
          <div className="mb-6 flex items-center gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
            <AlertTriangle className="h-5 w-5 shrink-0 text-amber-400" />
            <span>
              Backend API is unreachable at <code className="font-mono">/api</code>. Start the
              FastAPI server on port 8000 before uploading audio.
            </span>
          </div>
        )}

        {health && !health.hf_token_configured && (
          <div className="mb-6 flex items-center gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
            <AlertTriangle className="h-5 w-5 shrink-0 text-amber-400" />
            <span>
              <code className="font-mono font-semibold">HF_TOKEN</code> is not configured on the
              backend. Set it in <code className="font-mono">.env</code> and accept{' '}
              <code className="font-mono">pyannote/speaker-diarization-community-1</code> terms on
              Hugging Face.
            </span>
          </div>
        )}

        {/* Main Workspace View */}
        {!jobId ? (
          <UploadPanel
            onSubmit={handleUploadSubmit}
            isSubmitting={isSubmitting}
            errorMessage={uploadError}
          />
        ) : !job || job.status !== 'completed' ? (
          job ? (
            <ProcessingStatusView job={job} onReset={handleReset} />
          ) : (
            <div className="mx-auto max-w-2xl rounded-2xl border border-studio-border bg-studio-panel p-8 text-center text-sm text-slate-400">
              Initializing job <span className="font-mono text-indigo-300">{jobId}</span>...
            </div>
          )
        ) : (
          <StudioView job={job} onJobUpdated={setJob} onReset={handleReset} />
        )}
      </div>
    </div>
  );
};

export default App;
