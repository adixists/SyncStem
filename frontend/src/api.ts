import type { HealthResponse, JobResponse, UploadOptions } from './types';

const API_BASE = '/api';

async function parseError(response: Response): Promise<string> {
  try {
    const data = await response.json();
    if (typeof data?.detail === 'string') return data.detail;
    if (typeof data?.message === 'string') return data.message;
  } catch {
    // Ignore non-JSON error bodies
  }
  return `Request failed with status ${response.status}`;
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch(`${API_BASE}/health`);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function uploadAudioJob(options: UploadOptions): Promise<{ job_id: string }> {
  const formData = new FormData();
  formData.append('file', options.file);

  if (options.speakerMode === 'exact') {
    formData.append('num_speakers', String(options.exactSpeakers));
  } else {
    formData.append('min_speakers', String(options.minSpeakers));
    formData.append('max_speakers', String(options.maxSpeakers));
  }
  formData.append('merge_gap_ms', String(options.mergeGapMs));
  formData.append('overlap_mode', options.overlapMode);

  const res = await fetch(`${API_BASE}/upload`, {
    method: 'POST',
    body: formData,
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchJob(jobId: string): Promise<JobResponse> {
  const res = await fetch(`${API_BASE}/jobs/${encodeURIComponent(jobId)}`);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function renameSpeakers(
  jobId: string,
  names: Record<string, string>,
): Promise<JobResponse> {
  const res = await fetch(`${API_BASE}/jobs/${encodeURIComponent(jobId)}/speakers`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ names }),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}
