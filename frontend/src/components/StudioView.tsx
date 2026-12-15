import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Layers,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
} from 'lucide-react';
import type WaveSurfer from 'wavesurfer.js';
import { renameSpeakers } from '../api';
import type { JobResponse } from '../types';
import { SPEAKER_PALETTE, formatClockTime } from '../utils';
import { WaveformTrackRow } from './WaveformTrackRow';

interface StudioViewProps {
  job: JobResponse;
  onJobUpdated: (updated: JobResponse) => void;
  onReset: () => void;
}

const ORIGINAL_TRACK_ID = '__original__';

export const StudioView: React.FC<StudioViewProps> = ({ job, onJobUpdated, onReset }) => {
  const wavesurfersRef = useRef<Map<string, WaveSurfer>>(new Map());
  const isSyncingRef = useRef(false);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [durations, setDurations] = useState<Record<string, number>>({});
  const [readyCount, setReadyCount] = useState(0);
  const [showTimestamps, setShowTimestamps] = useState(false);

  // Mute the Original Mix by default so individual speaker stems sum cleanly at 1x volume.
  const [mutedTracks, setMutedTracks] = useState<Record<string, boolean>>({
    [ORIGINAL_TRACK_ID]: true,
  });
  const [soloTrackId, setSoloTrackId] = useState<string | null>(null);

  const totalDuration = useMemo(() => {
    const metaDur = job.audio_metadata?.duration_sec ?? 0;
    const loadedDurs = Object.values(durations);
    return loadedDurs.length > 0 ? Math.max(...loadedDurs, metaDur) : metaDur;
  }, [durations, job.audio_metadata?.duration_sec]);

  const primaryTrackId = job.original_audio_url
    ? ORIGINAL_TRACK_ID
    : job.speakers[0]?.speaker_id ?? ORIGINAL_TRACK_ID;

  const isTrackEffectivelyMuted = useCallback(
    (trackId: string): boolean => {
      if (soloTrackId !== null) {
        return soloTrackId !== trackId;
      }
      return Boolean(mutedTracks[trackId]);
    },
    [mutedTracks, soloTrackId],
  );

  const handleRegister = useCallback((trackId: string, ws: WaveSurfer) => {
    wavesurfersRef.current.set(trackId, ws);
  }, []);

  const handleUnregister = useCallback((trackId: string) => {
    wavesurfersRef.current.delete(trackId);
  }, []);

  const handleReady = useCallback((trackId: string, durationSec: number) => {
    setDurations((prev) => ({ ...prev, [trackId]: durationSec }));
    setReadyCount(wavesurfersRef.current.size);
  }, []);

  const seekAllTracks = useCallback((sourceTrackId: string, timeSec: number) => {
    if (isSyncingRef.current) return;
    isSyncingRef.current = true;
    setCurrentTime(timeSec);

    wavesurfersRef.current.forEach((ws, id) => {
      if (id !== sourceTrackId) {
        try {
          ws.setTime(timeSec);
        } catch {
          // Ignore tracks still loading
        }
      }
    });

    requestAnimationFrame(() => {
      isSyncingRef.current = false;
    });
  }, []);

  const handleTimeUpdate = useCallback(
    (sourceTrackId: string, timeSec: number) => {
      if (sourceTrackId === primaryTrackId) {
        setCurrentTime(timeSec);
      }
    },
    [primaryTrackId],
  );

  const handleFinish = useCallback(
    (trackId: string) => {
      if (trackId === primaryTrackId) {
        setIsPlaying(false);
      }
    },
    [primaryTrackId],
  );

  const togglePlayPause = useCallback(() => {
    const instances = Array.from(wavesurfersRef.current.values());
    if (instances.length === 0) return;

    if (isPlaying) {
      instances.forEach((ws) => ws.pause());
      setIsPlaying(false);
    } else {
      // Re-align all tracks to exact master playhead before resuming.
      const anchorTime = wavesurfersRef.current.get(primaryTrackId)?.getCurrentTime() ?? currentTime;
      instances.forEach((ws) => {
        ws.setTime(anchorTime);
        void ws.play();
      });
      setIsPlaying(true);
    }
  }, [currentTime, isPlaying, primaryTrackId]);

  const handleSkipToStart = useCallback(() => {
    wavesurfersRef.current.forEach((ws) => {
      ws.setTime(0);
    });
    setCurrentTime(0);
  }, []);

  // Spacebar shortcut for Master Play/Pause (when not editing a speaker name)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        e.code === 'Space' &&
        target?.tagName !== 'INPUT' &&
        target?.tagName !== 'TEXTAREA' &&
        target?.tagName !== 'BUTTON'
      ) {
        e.preventDefault();
        togglePlayPause();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlayPause]);

  const handleToggleMute = useCallback((trackId: string) => {
    setSoloTrackId((currSolo) => (currSolo === trackId ? null : currSolo));
    setMutedTracks((prev) => ({ ...prev, [trackId]: !prev[trackId] }));
  }, []);

  const handleToggleSolo = useCallback((trackId: string) => {
    setSoloTrackId((prev) => (prev === trackId ? null : trackId));
  }, []);

  const handleRenameSpeaker = useCallback(
    async (speakerId: string, newName: string) => {
      const updated = await renameSpeakers(job.job_id, { [speakerId]: newName });
      onJobUpdated(updated);
    },
    [job.job_id, onJobUpdated],
  );

  const allTracksCount = (job.original_audio_url ? 1 : 0) + job.speakers.length;

  return (
    <div className="space-y-6">
      {/* Master Transport & Export Header */}
      <div className="sticky top-3 z-20 rounded-2xl border border-studio-border bg-studio-panel/95 p-4 shadow-2xl shadow-black/60 backdrop-blur-md sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          {/* Transport Buttons & Scrubber */}
          <div className="flex flex-1 flex-wrap items-center gap-3 sm:gap-4">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSkipToStart}
                title="Jump to start"
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-studio-border bg-studio-surface text-slate-300 transition hover:border-slate-500 hover:text-white"
              >
                <SkipBack className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={togglePlayPause}
                disabled={readyCount === 0}
                className="flex h-11 items-center gap-2 rounded-xl bg-indigo-600 px-5 text-sm font-semibold text-white shadow-lg shadow-indigo-600/30 transition hover:bg-indigo-500 disabled:opacity-50"
              >
                {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                <span>{isPlaying ? 'Pause' : 'Play All'}</span>
              </button>
            </div>

            {/* Shared Timeline Scrubber */}
            <div className="flex min-w-[200px] flex-1 items-center gap-3">
              <span className="w-20 text-right font-mono text-xs font-semibold text-indigo-300">
                {formatClockTime(currentTime, true)}
              </span>
              <input
                type="range"
                min={0}
                max={totalDuration || 1}
                step={0.01}
                value={Math.min(currentTime, totalDuration || 1)}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  seekAllTracks('__scrubber__', next);
                }}
                aria-label="Master timeline scrubber"
                className="studio-slider flex-1"
              />
              <span className="w-20 font-mono text-xs text-slate-400">
                {formatClockTime(totalDuration, true)}
              </span>
            </div>
          </div>

          {/* Primary Actions */}
          <div className="flex flex-wrap items-center gap-2.5">
            {job.download_all_url && (
              <a
                href={job.download_all_url}
                download={`voicestem_${job.job_id}_stems.zip`}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-emerald-600/20 transition hover:bg-emerald-500"
              >
                <Archive className="h-4 w-4" />
                <span>Download All Tracks (.ZIP)</span>
              </a>
            )}
            <button
              type="button"
              onClick={onReset}
              className="inline-flex items-center gap-1.5 rounded-xl border border-studio-border bg-studio-surface px-3.5 py-2.5 text-xs font-semibold text-slate-300 transition hover:border-slate-500 hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>New Audio</span>
            </button>
          </div>
        </div>

        {/* Metadata Verification Bar */}
        {job.audio_metadata && (
          <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-studio-border/80 pt-3 text-xs text-slate-400">
            <span className="inline-flex items-center gap-1.5 font-medium text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Zero-Drift Synced ({job.audio_metadata.duration_ms.toFixed(1)} ms)
            </span>
            <span>
              {job.detected_speaker_count} Speaker{job.detected_speaker_count === 1 ? '' : 's'}{' '}
              Detected
            </span>
            <span>
              {job.audio_metadata.sample_rate.toLocaleString()} Hz •{' '}
              {job.audio_metadata.channels === 1 ? 'Mono' : `${job.audio_metadata.channels} Channels`}
            </span>
            {job.overlaps.length > 0 && (
              <span className="text-amber-300">
                {job.overlaps.length} Overlapping Speech Region
                {job.overlaps.length === 1 ? '' : 's'} Flagged
              </span>
            )}
            <span className="ml-auto text-[11px] text-slate-500">
              {readyCount}/{allTracksCount} waveforms synced • Press Space to Play/Pause
            </span>
          </div>
        )}
      </div>

      {/* Multi-Track Stack */}
      <div className="space-y-3">
        {job.original_audio_url && (
          <WaveformTrackRow
            trackId={ORIGINAL_TRACK_ID}
            title="Original Mixed Recording"
            subtitle={`${job.audio_metadata?.original_filename ?? 'source'} • Muted by default for clean stem playback`}
            streamUrl={job.original_audio_url}
            waveColor="#475569"
            progressColor="#94a3b8"
            dotClassName="bg-slate-400"
            isOriginal
            isMuted={Boolean(mutedTracks[ORIGINAL_TRACK_ID])}
            isSoloed={soloTrackId === ORIGINAL_TRACK_ID}
            effectivelyMuted={isTrackEffectivelyMuted(ORIGINAL_TRACK_ID)}
            onToggleMute={handleToggleMute}
            onToggleSolo={handleToggleSolo}
            onRegister={handleRegister}
            onUnregister={handleUnregister}
            onReady={handleReady}
            onSeekAll={seekAllTracks}
            onTimeUpdate={handleTimeUpdate}
            onFinish={handleFinish}
          />
        )}

        {job.speakers.map((spk, idx) => {
          const palette = SPEAKER_PALETTE[idx % SPEAKER_PALETTE.length];
          const speakerSegments = job.segments.filter((s) => s.speaker_id === spk.speaker_id);

          return (
            <WaveformTrackRow
              key={spk.speaker_id}
              trackId={spk.speaker_id}
              title={spk.display_name}
              subtitle={`${spk.raw_label} → ${spk.filename} (${spk.segment_count} turns • ${spk.exported_duration_ms.toFixed(0)} ms)`}
              streamUrl={spk.stream_url}
              downloadUrl={spk.download_url}
              downloadFilename={spk.filename}
              waveColor={palette.wave}
              progressColor={palette.progress}
              badgeClassName={palette.badgeBg}
              dotClassName={palette.dot}
              isMuted={Boolean(mutedTracks[spk.speaker_id])}
              isSoloed={soloTrackId === spk.speaker_id}
              effectivelyMuted={isTrackEffectivelyMuted(spk.speaker_id)}
              speakingDurationSec={spk.speaking_duration_sec}
              speakingPercentage={spk.speaking_percentage}
              segments={speakerSegments}
              onToggleMute={handleToggleMute}
              onToggleSolo={handleToggleSolo}
              onRename={handleRenameSpeaker}
              onRegister={handleRegister}
              onUnregister={handleUnregister}
              onReady={handleReady}
              onSeekAll={seekAllTracks}
              onTimeUpdate={handleTimeUpdate}
              onFinish={handleFinish}
            />
          );
        })}
      </div>

      {/* Collapsible Timestamp & Overlap Inspector */}
      <div className="rounded-xl border border-studio-border bg-studio-panel/80">
        <button
          type="button"
          onClick={() => setShowTimestamps((v) => !v)}
          className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-medium text-slate-200 transition hover:bg-studio-surface/40"
        >
          <span className="inline-flex items-center gap-2">
            <Layers className="h-4 w-4 text-indigo-400" />
            <span>
              Timestamp Segments &amp; Overlaps ({job.segments.length} segments,{' '}
              {job.overlaps.length} overlaps)
            </span>
          </span>
          {showTimestamps ? (
            <ChevronUp className="h-4 w-4 text-slate-400" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-400" />
          )}
        </button>

        {showTimestamps && (
          <div className="max-h-72 overflow-y-auto border-t border-studio-border px-4 py-3">
            <div className="grid gap-1.5 text-xs">
              {job.segments.map((seg, i) => {
                const spk = job.speakers.find((s) => s.speaker_id === seg.speaker_id);
                return (
                  <button
                    key={`${seg.speaker_id}-${i}`}
                    type="button"
                    onClick={() => seekAllTracks('__table__', seg.start_sec)}
                    className="flex items-center justify-between rounded-lg border border-transparent px-2.5 py-1.5 text-left transition hover:border-studio-border hover:bg-studio-surface/60"
                  >
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-indigo-300">
                        {formatClockTime(seg.start_sec, true)} – {formatClockTime(seg.end_sec, true)}
                      </span>
                      <span className="font-semibold text-slate-200">
                        {spk?.display_name ?? seg.speaker_id}
                      </span>
                      {seg.is_overlapping && (
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                          Overlap ({seg.overlapping_speakers.join(', ')})
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-slate-500">{seg.duration_sec.toFixed(2)}s</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
