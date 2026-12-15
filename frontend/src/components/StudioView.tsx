import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FastForward,
  Layers,
  Pause,
  Play,
  Rewind,
  RotateCcw,
  SkipBack,
  Volume2,
} from 'lucide-react';
import type WaveSurfer from 'wavesurfer.js';
import { renameSpeakers } from '../api';
import type { JobResponse } from '../types';
import { SPEAKER_PALETTE, formatClockTime, formatSpokenDuration } from '../utils';
import { WaveformTrackRow } from './WaveformTrackRow';

interface StudioViewProps {
  job: JobResponse;
  onJobUpdated: (updated: JobResponse) => void;
  onReset: () => void;
}

const ORIGINAL_TRACK_ID = '__original__';
const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2] as const;

export const StudioView: React.FC<StudioViewProps> = ({ job, onJobUpdated, onReset }) => {
  const wavesurfersRef = useRef<Map<string, WaveSurfer>>(new Map());
  const isSyncingRef = useRef(false);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [durations, setDurations] = useState<Record<string, number>>({});
  const [readyCount, setReadyCount] = useState(0);
  const [showTimestamps, setShowTimestamps] = useState(false);
  const [segmentFilter, setSegmentFilter] = useState<string>('all');

  // Mute Original Mix by default so individual speaker stems sum cleanly at 1x volume.
  const [mutedTracks, setMutedTracks] = useState<Record<string, boolean>>({
    [ORIGINAL_TRACK_ID]: true,
  });
  const [soloTrackId, setSoloTrackId] = useState<string | null>(null);
  const [volumes, setVolumes] = useState<Record<string, number>>({});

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

  const seekAllTracks = useCallback(
    (sourceTrackId: string, rawTimeSec: number) => {
      if (isSyncingRef.current) return;
      const clamped = Math.max(0, Math.min(totalDuration || rawTimeSec, rawTimeSec));
      isSyncingRef.current = true;
      setCurrentTime(clamped);

      wavesurfersRef.current.forEach((ws, id) => {
        if (id !== sourceTrackId) {
          try {
            ws.setTime(clamped);
          } catch {
            // Ignore tracks still loading
          }
        }
      });

      requestAnimationFrame(() => {
        isSyncingRef.current = false;
      });
    },
    [totalDuration],
  );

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
      const anchorTime = wavesurfersRef.current.get(primaryTrackId)?.getCurrentTime() ?? currentTime;
      instances.forEach((ws) => {
        ws.setTime(anchorTime);
        void ws.play();
      });
      setIsPlaying(true);
    }
  }, [currentTime, isPlaying, primaryTrackId]);

  const handleSkipBy = useCallback(
    (deltaSec: number) => {
      seekAllTracks('__skip__', currentTime + deltaSec);
    },
    [currentTime, seekAllTracks],
  );

  const handleSkipToStart = useCallback(() => {
    seekAllTracks('__start__', 0);
  }, [seekAllTracks]);

  // Keyboard shortcuts: Space (Play/Pause), Left/Right arrows (-5s / +5s)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT'
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlayPause();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        handleSkipBy(-5);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        handleSkipBy(5);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSkipBy, togglePlayPause]);

  const handleToggleMute = useCallback((trackId: string) => {
    setSoloTrackId((currSolo) => (currSolo === trackId ? null : currSolo));
    setMutedTracks((prev) => ({ ...prev, [trackId]: !prev[trackId] }));
  }, []);

  const handleToggleSolo = useCallback((trackId: string) => {
    setSoloTrackId((prev) => (prev === trackId ? null : trackId));
  }, []);

  const handleVolumeChange = useCallback((trackId: string, volume: number) => {
    setVolumes((prev) => ({ ...prev, [trackId]: volume }));
  }, []);

  const handleResetMix = useCallback(() => {
    setSoloTrackId(null);
    setMutedTracks({ [ORIGINAL_TRACK_ID]: true });
    setVolumes({});
  }, []);

  const handleJumpToNextTurn = useCallback(
    (speakerId: string) => {
      const spkSegs = job.segments.filter((s) => s.speaker_id === speakerId);
      if (spkSegs.length === 0) return;
      const next = spkSegs.find((s) => s.start_sec > currentTime + 0.08) ?? spkSegs[0];
      seekAllTracks('__next_turn__', next.start_sec);
    },
    [currentTime, job.segments, seekAllTracks],
  );

  const handleRenameSpeaker = useCallback(
    async (speakerId: string, newName: string) => {
      const updated = await renameSpeakers(job.job_id, { [speakerId]: newName });
      onJobUpdated(updated);
    },
    [job.job_id, onJobUpdated],
  );

  const speakerPaletteMap = useMemo(() => {
    const map = new Map<string, (typeof SPEAKER_PALETTE)[number]>();
    job.speakers.forEach((spk, idx) => {
      map.set(spk.speaker_id, SPEAKER_PALETTE[idx % SPEAKER_PALETTE.length]);
    });
    return map;
  }, [job.speakers]);

  const activeSpeakersNow = useMemo(() => {
    const active = new Set<string>();
    for (const seg of job.segments) {
      if (currentTime >= seg.start_sec && currentTime <= seg.end_sec) {
        active.add(seg.speaker_id);
      }
    }
    return active;
  }, [currentTime, job.segments]);

  const filteredSegments = useMemo(() => {
    if (segmentFilter === 'all') return job.segments;
    if (segmentFilter === 'overlaps') return job.segments.filter((s) => s.is_overlapping);
    return job.segments.filter((s) => s.speaker_id === segmentFilter);
  }, [job.segments, segmentFilter]);

  const totalSpeakingSum = useMemo(
    () => job.speakers.reduce((acc, s) => acc + s.speaking_duration_sec, 0) || 1,
    [job.speakers],
  );

  const allTracksCount = (job.original_audio_url ? 1 : 0) + job.speakers.length;
  const playheadPct = totalDuration > 0 ? Math.min(100, (currentTime / totalDuration) * 100) : 0;

  return (
    <div className="space-y-6">
      {/* Sticky Master DAW Console */}
      <div className="sticky top-3 z-20 rounded-2xl border border-studio-border bg-studio-panel/95 p-4 shadow-2xl shadow-black/70 backdrop-blur-md sm:p-5">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
          {/* Transport Controls */}
          <div className="flex flex-1 flex-wrap items-center gap-2.5 sm:gap-3">
            <div className="flex items-center gap-1.5">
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
                onClick={() => handleSkipBy(-5)}
                title="Rewind 5s (Left Arrow)"
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-studio-border bg-studio-surface text-slate-300 transition hover:border-slate-500 hover:text-white"
              >
                <Rewind className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={togglePlayPause}
                disabled={readyCount === 0}
                className="flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 px-5 text-sm font-semibold text-white shadow-lg shadow-indigo-600/30 transition hover:from-indigo-500 hover:to-violet-500 disabled:opacity-50"
              >
                {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                <span>{isPlaying ? 'Pause' : 'Play All'}</span>
              </button>
              <button
                type="button"
                onClick={() => handleSkipBy(5)}
                title="Forward 5s (Right Arrow)"
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-studio-border bg-studio-surface text-slate-300 transition hover:border-slate-500 hover:text-white"
              >
                <FastForward className="h-4 w-4" />
              </button>
            </div>

            {/* Scrubber & Clock */}
            <div className="flex min-w-[210px] flex-1 items-center gap-3">
              <span className="w-20 text-right font-mono text-xs font-semibold text-indigo-300">
                {formatClockTime(currentTime, true)}
              </span>
              <input
                type="range"
                min={0}
                max={totalDuration || 1}
                step={0.01}
                value={Math.min(currentTime, totalDuration || 1)}
                onChange={(e) => seekAllTracks('__scrubber__', Number(e.target.value))}
                aria-label="Master timeline scrubber"
                className="studio-slider flex-1"
              />
              <span className="w-20 font-mono text-xs text-slate-400">
                {formatClockTime(totalDuration, true)}
              </span>
            </div>

            {/* Speed Selector */}
            <div className="inline-flex items-center rounded-xl border border-studio-border bg-studio-bg/80 p-1">
              {PLAYBACK_RATES.map((rate) => (
                <button
                  key={rate}
                  type="button"
                  onClick={() => setPlaybackRate(rate)}
                  className={`rounded-lg px-2 py-1 font-mono text-[11px] font-semibold transition ${
                    playbackRate === rate
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {rate}x
                </button>
              ))}
            </div>
          </div>

          {/* Export & Mix Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleResetMix}
              title="Unmute all speakers and mute original mix"
              className="inline-flex items-center gap-1.5 rounded-xl border border-studio-border bg-studio-surface px-3 py-2.5 text-xs font-semibold text-slate-300 transition hover:border-slate-500 hover:text-white"
            >
              <Volume2 className="h-3.5 w-3.5 text-indigo-400" />
              <span>Reset Mix</span>
            </button>

            {job.download_all_url && (
              <a
                href={job.download_all_url}
                download={`voicestem_${job.job_id}_stems.zip`}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-emerald-600/25 transition hover:bg-emerald-500"
              >
                <Archive className="h-4 w-4" />
                <span>Download All (.ZIP)</span>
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

        {/* Interactive Multi-Speaker Conversation Minimap */}
        {totalDuration > 0 && (
          <div className="mt-4">
            <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-400">
              <span className="font-medium text-slate-300">
                Conversation Map (click anywhere to seek all tracks)
              </span>
              <div className="flex flex-wrap items-center gap-3">
                {job.speakers.map((spk, idx) => {
                  const pal = SPEAKER_PALETTE[idx % SPEAKER_PALETTE.length];
                  return (
                    <span key={spk.speaker_id} className="inline-flex items-center gap-1.5">
                      <span className={`h-2 w-2 rounded-full ${pal.dot}`} />
                      <span>{spk.display_name}</span>
                    </span>
                  );
                })}
                {job.overlaps.length > 0 && (
                  <span className="inline-flex items-center gap-1.5 text-amber-300">
                    <span className="h-2 w-2 rounded-sm bg-amber-400" />
                    <span>Overlap</span>
                  </span>
                )}
              </div>
            </div>

            <div
              role="slider"
              tabIndex={0}
              aria-label="Conversation timeline map"
              aria-valuemin={0}
              aria-valuemax={totalDuration}
              aria-valuenow={currentTime}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                seekAllTracks('__minimap__', ratio * totalDuration);
              }}
              className="relative cursor-pointer overflow-hidden rounded-lg border border-studio-border bg-studio-bg/95 p-1.5"
            >
              <div className="space-y-1">
                {job.speakers.map((spk, idx) => {
                  const pal = SPEAKER_PALETTE[idx % SPEAKER_PALETTE.length];
                  const segs = job.segments.filter((s) => s.speaker_id === spk.speaker_id);
                  return (
                    <div key={spk.speaker_id} className="relative h-2.5 w-full rounded bg-slate-900/90">
                      {segs.map((seg, i) => {
                        const leftPct = (seg.start_sec / totalDuration) * 100;
                        const widthPct = Math.max(0.35, (seg.duration_sec / totalDuration) * 100);
                        return (
                          <div
                            key={i}
                            style={{
                              left: `${leftPct}%`,
                              width: `${widthPct}%`,
                              backgroundColor: pal.accentHex,
                            }}
                            className="absolute bottom-0 top-0 rounded-sm opacity-85"
                          />
                        );
                      })}
                    </div>
                  );
                })}
              </div>

              {/* Overlap Highlights */}
              {job.overlaps.map((ov, i) => (
                <div
                  key={`ov-${i}`}
                  style={{
                    left: `${(ov.start_sec / totalDuration) * 100}%`,
                    width: `${Math.max(0.4, (ov.duration_sec / totalDuration) * 100)}%`,
                  }}
                  className="pointer-events-none absolute bottom-0 top-0 border-x border-amber-400/70 bg-amber-400/20"
                />
              ))}

              {/* Live Playhead Needle */}
              <div
                style={{ left: `${playheadPct}%` }}
                className="pointer-events-none absolute bottom-0 top-0 w-0.5 bg-white shadow-[0_0_8px_rgba(255,255,255,0.9)]"
              />
            </div>
          </div>
        )}

        {/* Metadata & Talk-Time Distribution Bar */}
        {job.audio_metadata && (
          <div className="mt-3 flex flex-col gap-2.5 border-t border-studio-border/80 pt-3">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1.5 font-medium text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Zero-Drift Synced ({job.audio_metadata.duration_ms.toFixed(1)} ms)
              </span>
              <span>
                {job.detected_speaker_count} Speaker{job.detected_speaker_count === 1 ? '' : 's'}
              </span>
              <span>
                {job.audio_metadata.sample_rate.toLocaleString()} Hz •{' '}
                {job.audio_metadata.channels === 1
                  ? 'Mono'
                  : `${job.audio_metadata.channels} Channels`}
              </span>
              {job.overlaps.length > 0 && (
                <span className="text-amber-300">
                  {job.overlaps.length} Overlap{job.overlaps.length === 1 ? '' : 's'} Flagged
                </span>
              )}
              <span className="ml-auto font-mono text-[11px] text-slate-500">
                {readyCount}/{allTracksCount} synced • Space Play/Pause • ←/→ ±5s
              </span>
            </div>

            {job.speakers.length > 0 && (
              <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-slate-900">
                {job.speakers.map((spk, idx) => {
                  const pal = SPEAKER_PALETTE[idx % SPEAKER_PALETTE.length];
                  const sharePct = (spk.speaking_duration_sec / totalSpeakingSum) * 100;
                  return (
                    <div
                      key={spk.speaker_id}
                      title={`${spk.display_name}: ${formatSpokenDuration(spk.speaking_duration_sec)} (${spk.speaking_percentage.toFixed(1)}%)`}
                      style={{
                        width: `${sharePct}%`,
                        backgroundColor: pal.accentHex,
                      }}
                      className="h-full transition-all"
                    />
                  );
                })}
              </div>
            )}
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
            peaks={job.original_peaks}
            durationSec={job.audio_metadata?.duration_sec}
            waveColor="#475569"
            progressColor="#94a3b8"
            dotClassName="bg-slate-400"
            isOriginal
            isMuted={Boolean(mutedTracks[ORIGINAL_TRACK_ID])}
            isSoloed={soloTrackId === ORIGINAL_TRACK_ID}
            effectivelyMuted={isTrackEffectivelyMuted(ORIGINAL_TRACK_ID)}
            volume={volumes[ORIGINAL_TRACK_ID] ?? 1}
            playbackRate={playbackRate}
            onToggleMute={handleToggleMute}
            onToggleSolo={handleToggleSolo}
            onVolumeChange={handleVolumeChange}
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
              peaks={spk.peaks}
              durationSec={job.audio_metadata?.duration_sec}
              downloadUrl={spk.download_url}
              downloadFilename={spk.filename}
              waveColor={palette.wave}
              progressColor={palette.progress}
              badgeClassName={palette.badgeBg}
              dotClassName={palette.dot}
              activeBorderClass={palette.activeBorder}
              isMuted={Boolean(mutedTracks[spk.speaker_id])}
              isSoloed={soloTrackId === spk.speaker_id}
              effectivelyMuted={isTrackEffectivelyMuted(spk.speaker_id)}
              isSpeakingNow={activeSpeakersNow.has(spk.speaker_id)}
              volume={volumes[spk.speaker_id] ?? 1}
              playbackRate={playbackRate}
              speakingDurationSec={spk.speaking_duration_sec}
              speakingPercentage={spk.speaking_percentage}
              segments={speakerSegments}
              onToggleMute={handleToggleMute}
              onToggleSolo={handleToggleSolo}
              onVolumeChange={handleVolumeChange}
              onJumpToNextTurn={handleJumpToNextTurn}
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

      {/* Collapsible Filterable Timestamp & Overlap Inspector */}
      <div className="rounded-xl border border-studio-border bg-studio-panel/85">
        <button
          type="button"
          onClick={() => setShowTimestamps((v) => !v)}
          className="flex w-full items-center justify-between px-4 py-3.5 text-left text-sm font-medium text-slate-200 transition hover:bg-studio-surface/40"
        >
          <span className="inline-flex items-center gap-2">
            <Layers className="h-4 w-4 text-indigo-400" />
            <span>
              Interactive Timestamp Log ({job.segments.length} segments, {job.overlaps.length}{' '}
              overlaps)
            </span>
          </span>
          {showTimestamps ? (
            <ChevronUp className="h-4 w-4 text-slate-400" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-400" />
          )}
        </button>

        {showTimestamps && (
          <div className="border-t border-studio-border">
            {/* Filter Chips */}
            <div className="flex flex-wrap items-center gap-2 border-b border-studio-border/70 px-4 py-2.5">
              <button
                type="button"
                onClick={() => setSegmentFilter('all')}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  segmentFilter === 'all'
                    ? 'bg-indigo-600 text-white'
                    : 'bg-studio-surface text-slate-400 hover:text-slate-200'
                }`}
              >
                All Turns ({job.segments.length})
              </button>
              {job.overlaps.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSegmentFilter('overlaps')}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                    segmentFilter === 'overlaps'
                      ? 'bg-amber-500 text-slate-950'
                      : 'bg-studio-surface text-amber-300 hover:bg-amber-500/20'
                  }`}
                >
                  Overlaps Only ({job.segments.filter((s) => s.is_overlapping).length})
                </button>
              )}
              {job.speakers.map((spk, idx) => {
                const pal = SPEAKER_PALETTE[idx % SPEAKER_PALETTE.length];
                return (
                  <button
                    key={spk.speaker_id}
                    type="button"
                    onClick={() => setSegmentFilter(spk.speaker_id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                      segmentFilter === spk.speaker_id
                        ? 'bg-slate-700 text-white ring-1 ring-slate-500'
                        : 'bg-studio-surface text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <span className={`h-2 w-2 rounded-full ${pal.dot}`} />
                    <span>{spk.display_name}</span>
                  </button>
                );
              })}
            </div>

            <div className="max-h-72 overflow-y-auto px-4 py-3">
              <div className="grid gap-1.5 text-xs">
                {filteredSegments.map((seg, i) => {
                  const spk = job.speakers.find((s) => s.speaker_id === seg.speaker_id);
                  const pal = speakerPaletteMap.get(seg.speaker_id);
                  const isCurrent = currentTime >= seg.start_sec && currentTime <= seg.end_sec;

                  return (
                    <button
                      key={`${seg.speaker_id}-${i}`}
                      type="button"
                      onClick={() => seekAllTracks('__table__', seg.start_sec)}
                      className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-left transition ${
                        isCurrent
                          ? 'border-indigo-500/50 bg-indigo-500/15'
                          : 'border-transparent hover:border-studio-border hover:bg-studio-surface/60'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <span
                          className={`h-2 w-2 rounded-full ${pal?.dot ?? 'bg-slate-400'}`}
                        />
                        <span className="font-mono text-indigo-300">
                          {formatClockTime(seg.start_sec, true)} –{' '}
                          {formatClockTime(seg.end_sec, true)}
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
          </div>
        )}
      </div>
    </div>
  );
};
