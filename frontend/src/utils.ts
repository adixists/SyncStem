export function formatClockTime(seconds: number, showMs = false): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return showMs ? '00:00.000' : '00:00';
  }
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const base = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  if (!showMs) return base;
  const ms = Math.round((seconds - Math.floor(seconds)) * 1000) % 1000;
  return `${base}.${String(ms).padStart(3, '0')}`;
}

export function formatSpokenDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0s';
  const totalSec = Math.round(seconds);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins === 0) return `${secs}s`;
  return `${mins}m ${secs}s`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const SPEAKER_PALETTE = [
  {
    name: 'indigo',
    wave: '#4f46e5',
    progress: '#818cf8',
    accentHex: '#818cf8',
    badgeBg: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
    dot: 'bg-indigo-400',
    activeBorder: 'border-indigo-400/70 shadow-lg shadow-indigo-500/15',
  },
  {
    name: 'emerald',
    wave: '#059669',
    progress: '#34d399',
    accentHex: '#34d399',
    badgeBg: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    dot: 'bg-emerald-400',
    activeBorder: 'border-emerald-400/70 shadow-lg shadow-emerald-500/15',
  },
  {
    name: 'amber',
    wave: '#d97706',
    progress: '#fbbf24',
    accentHex: '#fbbf24',
    badgeBg: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    dot: 'bg-amber-400',
    activeBorder: 'border-amber-400/70 shadow-lg shadow-amber-500/15',
  },
  {
    name: 'rose',
    wave: '#e11d48',
    progress: '#fb7185',
    accentHex: '#fb7185',
    badgeBg: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    dot: 'bg-rose-400',
    activeBorder: 'border-rose-400/70 shadow-lg shadow-rose-500/15',
  },
  {
    name: 'cyan',
    wave: '#0891b2',
    progress: '#22d3ee',
    accentHex: '#22d3ee',
    badgeBg: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
    dot: 'bg-cyan-400',
    activeBorder: 'border-cyan-400/70 shadow-lg shadow-cyan-500/15',
  },
  {
    name: 'violet',
    wave: '#7c3aed',
    progress: '#a78bfa',
    accentHex: '#a78bfa',
    badgeBg: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
    dot: 'bg-violet-400',
    activeBorder: 'border-violet-400/70 shadow-lg shadow-violet-500/15',
  },
] as const;
