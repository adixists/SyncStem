import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Download,
  Headphones,
  Pencil,
  SkipForward,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import WaveSurfer from 'wavesurfer.js';
import type { SpeakerSegment } from '../types';
import { formatSpokenDuration } from '../utils';

interface WaveformTrackRowProps {
  trackId: string;
  title: string;
  subtitle: string;
  streamUrl: string;
  peaks?: number[];
  durationSec?: number;
  downloadUrl?: string;
  downloadFilename?: string;
  waveColor: string;
  progressColor: string;
  badgeClassName?: string;
  dotClassName?: string;
  activeBorderClass?: string;
  isOriginal?: boolean;
  isMuted: boolean;
  isSoloed: boolean;
  effectivelyMuted: boolean;
  isSpeakingNow?: boolean;
  volume: number;
  playbackRate: number;
  speakingDurationSec?: number;
  speakingPercentage?: number;
  segments?: SpeakerSegment[];
  onToggleMute: (trackId: string) => void;
  onToggleSolo: (trackId: string) => void;
  onVolumeChange: (trackId: string, volume: number) => void;
  onJumpToNextTurn?: (trackId: string) => void;
  onRename?: (trackId: string, newName: string) => Promise<void>;
  onRegister: (trackId: string, ws: WaveSurfer) => void;
  onUnregister: (trackId: string) => void;
  onReady: (trackId: string, durationSec: number) => void;
  onSeekAll: (sourceTrackId: string, timeSec: number) => void;
  onTimeUpdate: (sourceTrackId: string, timeSec: number) => void;
  onFinish: (trackId: string) => void;
}

export const WaveformTrackRow: React.FC<WaveformTrackRowProps> = ({
  trackId,
  title,
  subtitle,
  streamUrl,
  peaks,
  durationSec,
  downloadUrl,
  downloadFilename,
  waveColor,
  progressColor,
  badgeClassName = 'bg-slate-700/40 text-slate-300 border-slate-600/50',
  dotClassName = 'bg-slate-400',
  activeBorderClass = 'border-indigo-400/70 shadow-lg shadow-indigo-500/15',
  isOriginal = false,
  isMuted,
  isSoloed,
  effectivelyMuted,
  isSpeakingNow = false,
  volume,
  playbackRate,
  speakingDurationSec,
  speakingPercentage,
  segments = [],
  onToggleMute,
  onToggleSolo,
  onVolumeChange,
  onJumpToNextTurn,
  onRename,
  onRegister,
  onUnregister,
  onReady,
  onSeekAll,
  onTimeUpdate,
  onFinish,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WaveSurfer | null>(null);

  const [isLoaded, setIsLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isEditingName, setIsEditingName] = useState(false);
  const [draftName, setDraftName] = useState(title);

  const callbacksRef = useRef({
    onRegister,
    onUnregister,
    onReady,
    onSeekAll,
    onTimeUpdate,
    onFinish,
  });
  callbacksRef.current = {
    onRegister,
    onUnregister,
    onReady,
    onSeekAll,
    onTimeUpdate,
    onFinish,
  };

  useEffect(() => {
    setDraftName(title);
  }, [title]);

  useEffect(() => {
    if (!containerRef.current) return;

    setIsLoaded(false);
    setLoadError(null);

    const hasPrecomputedPeaks = Boolean(peaks && peaks.length > 0 && durationSec && durationSec > 0);
    const ws = WaveSurfer.create({
      container: containerRef.current,
      url: streamUrl,
      backend: 'MediaElement',
      ...(hasPrecomputedPeaks
        ? {
            peaks: [peaks!],
            duration: durationSec!,
          }
        : {}),
      waveColor,
      progressColor,
      cursorColor: '#f8fafc',
      cursorWidth: 2,
      height: 70,
      barWidth: 2,
      barGap: 1.5,
      barRadius: 2,
      normalize: false,
      interact: true,
    });

    wsRef.current = ws;
    callbacksRef.current.onRegister(trackId, ws);

    ws.on('ready', (duration) => {
      setIsLoaded(true);
      ws.setMuted(effectivelyMuted);
      ws.setVolume(volume);
      ws.setPlaybackRate(playbackRate);
      callbacksRef.current.onReady(trackId, duration);
    });

    ws.on('interaction', (newTime) => {
      callbacksRef.current.onSeekAll(trackId, newTime);
    });

    ws.on('timeupdate', (currentTime) => {
      callbacksRef.current.onTimeUpdate(trackId, currentTime);
    });

    ws.on('finish', () => {
      callbacksRef.current.onFinish(trackId);
    });

    ws.on('error', (err) => {
      setLoadError(err instanceof Error ? err.message : 'Failed to decode waveform');
    });

    return () => {
      callbacksRef.current.onUnregister(trackId);
      ws.destroy();
      wsRef.current = null;
    };
    // Intentionally recreate WaveSurfer only if trackId or streamUrl changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackId, streamUrl]);

  useEffect(() => {
    if (wsRef.current) {
      wsRef.current.setMuted(effectivelyMuted);
    }
  }, [effectivelyMuted]);

  useEffect(() => {
    if (wsRef.current) {
      wsRef.current.setVolume(volume);
    }
  }, [volume]);

  useEffect(() => {
    if (wsRef.current) {
      wsRef.current.setPlaybackRate(playbackRate);
    }
  }, [playbackRate]);

  const commitRename = async () => {
    setIsEditingName(false);
    const trimmed = draftName.trim();
    if (!onRename || !trimmed || trimmed === title) {
      setDraftName(title);
      return;
    }
    await onRename(trackId, trimmed);
  };

  const overlapCount = segments.filter((s) => s.is_overlapping).length;

  return (
    <div
      className={`relative overflow-hidden rounded-xl border transition-all duration-200 ${
        isOriginal
          ? effectivelyMuted
            ? 'border-slate-800 bg-studio-surface/50 opacity-85'
            : 'border-slate-600/80 bg-studio-surface/85 shadow-lg shadow-black/25'
          : effectivelyMuted
            ? 'border-studio-border/50 bg-studio-panel/55 opacity-70'
            : isSpeakingNow
              ? `${activeBorderClass} bg-studio-panel`
              : 'border-studio-border bg-studio-panel/95'
      }`}
    >
      {/* Left accent rail */}
      <div
        className="absolute bottom-0 left-0 top-0 w-1 transition-opacity"
        style={{
          backgroundColor: isOriginal ? '#64748b' : progressColor,
          opacity: effectivelyMuted ? 0.25 : isSpeakingNow ? 1 : 0.65,
        }}
      />

      <div className="flex flex-col gap-3 p-4 pl-5 lg:flex-row lg:items-center">
        {/* Left Track Controls */}
        <div className="flex w-full shrink-0 flex-col justify-between gap-2.5 lg:w-80">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span
                  className={`h-2.5 w-2.5 shrink-0 rounded-full ${dotClassName} ${
                    isSpeakingNow && !effectivelyMuted ? 'animate-ping' : ''
                  }`}
                />
                {isEditingName && !isOriginal ? (
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      onBlur={() => void commitRename()}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void commitRename();
                        if (e.key === 'Escape') {
                          setDraftName(title);
                          setIsEditingName(false);
                        }
                      }}
                      autoFocus
                      maxLength={48}
                      className="w-36 rounded border border-indigo-400 bg-studio-bg px-2 py-0.5 text-sm font-semibold text-slate-100 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void commitRename()}
                      className="rounded p-1 text-emerald-400 hover:bg-slate-800"
                      aria-label="Save speaker name"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <div className="flex min-w-0 items-center gap-1.5">
                    <h3 className="truncate text-sm font-semibold text-slate-100">{title}</h3>
                    {!isOriginal && onRename && (
                      <button
                        type="button"
                        onClick={() => setIsEditingName(true)}
                        title="Rename speaker (updates downloaded filename)"
                        className="rounded p-1 text-slate-500 transition hover:bg-slate-800 hover:text-slate-200"
                        aria-label={`Rename ${title}`}
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                    )}
                    {isSpeakingNow && !effectivelyMuted && !isOriginal && (
                      <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-wider text-emerald-300">
                        Speaking
                      </span>
                    )}
                  </div>
                )}
              </div>
              <p className="mt-0.5 truncate pl-4 font-mono text-[11px] text-slate-400">
                {subtitle}
              </p>
            </div>

            {!isOriginal && speakingDurationSec !== undefined && speakingPercentage !== undefined && (
              <span
                className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${badgeClassName}`}
              >
                {formatSpokenDuration(speakingDurationSec)} / {speakingPercentage.toFixed(0)}%
              </span>
            )}
          </div>

          {/* Mute / Solo / Volume / Next Turn / Download Controls */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => onToggleMute(trackId)}
              title={isMuted ? 'Unmute track' : 'Mute track'}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-semibold transition ${
                isMuted
                  ? 'border-rose-500/50 bg-rose-500/15 text-rose-300'
                  : 'border-studio-border bg-studio-bg/70 text-slate-300 hover:border-slate-500'
              }`}
            >
              {isMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              <span>M</span>
            </button>

            <button
              type="button"
              onClick={() => onToggleSolo(trackId)}
              title={isSoloed ? 'Exit Solo' : 'Solo this track'}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-semibold transition ${
                isSoloed
                  ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                  : 'border-studio-border bg-studio-bg/70 text-slate-300 hover:border-slate-500'
              }`}
            >
              <Headphones className="h-3.5 w-3.5" />
              <span>S</span>
            </button>

            {/* Per-track gain slider */}
            <div
              className="flex items-center gap-1.5 rounded-lg border border-studio-border bg-studio-bg/60 px-2 py-1"
              title={`Volume: ${Math.round(volume * 100)}%`}
            >
              <Volume1 className="h-3.5 w-3.5 text-slate-400" />
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={volume}
                onChange={(e) => onVolumeChange(trackId, Number(e.target.value))}
                aria-label={`${title} volume`}
                className="mini-slider w-14"
              />
            </div>

            {!isOriginal && onJumpToNextTurn && segments.length > 0 && (
              <button
                type="button"
                onClick={() => onJumpToNextTurn(trackId)}
                title="Jump to this speaker's next turn"
                className="inline-flex items-center gap-1 rounded-lg border border-studio-border bg-studio-bg/70 px-2 py-1 text-xs font-medium text-slate-300 transition hover:border-indigo-400/60 hover:text-indigo-200"
              >
                <SkipForward className="h-3.5 w-3.5" />
                <span>Next</span>
              </button>
            )}

            {downloadUrl && (
              <a
                href={downloadUrl}
                download={downloadFilename}
                className="ml-auto inline-flex items-center gap-1 rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-2.5 py-1 text-xs font-semibold text-indigo-300 transition hover:bg-indigo-500/20"
              >
                <Download className="h-3.5 w-3.5" />
                <span>MP3</span>
              </a>
            )}
          </div>

          {!isOriginal && overlapCount > 0 && (
            <p className="text-[11px] text-amber-300/85">
              {overlapCount} overlap turn{overlapCount > 1 ? 's' : ''} preserved cleanly
            </p>
          )}
        </div>

        {/* Right Interactive Waveform */}
        <div className="relative min-w-0 flex-1 rounded-lg border border-studio-border/80 bg-studio-bg/90 px-3 py-2">
          {!isLoaded && !loadError && (
            <div className="flex h-[70px] items-center justify-center text-xs text-slate-500">
              Rendering synchronized waveform...
            </div>
          )}
          {loadError && (
            <div className="flex h-[70px] items-center justify-center text-xs text-rose-400">
              {loadError}
            </div>
          )}
          <div
            ref={containerRef}
            className={isLoaded ? 'w-full' : 'pointer-events-none h-0 overflow-hidden opacity-0'}
          />
        </div>
      </div>
    </div>
  );
};
