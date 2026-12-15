export type JobStatus =
  | 'queued'
  | 'diarizing'
  | 'splitting'
  | 'exporting'
  | 'completed'
  | 'failed';

export type OverlapMode = 'exclusive' | 'duck' | 'preserve';

export interface SpeakerSegment {
  speaker_id: string;
  raw_label: string;
  start_sec: number;
  end_sec: number;
  duration_sec: number;
  is_overlapping: boolean;
  overlapping_speakers: string[];
}

export interface OverlapInterval {
  start_sec: number;
  end_sec: number;
  duration_sec: number;
  speakers: string[];
}

export interface SpeakerTrackInfo {
  speaker_id: string;
  raw_label: string;
  display_name: string;
  filename: string;
  speaking_duration_sec: number;
  speaking_percentage: number;
  segment_count: number;
  exported_duration_ms: number;
  download_url: string;
  stream_url: string;
  peaks?: number[];
}

export interface AudioMetadata {
  original_filename: string;
  sample_rate: number;
  channels: number;
  total_samples: number;
  duration_sec: number;
  duration_ms: number;
  format: string;
}

export interface JobProcessingParams {
  num_speakers: number | null;
  min_speakers: number;
  max_speakers: number;
  merge_gap_ms: number;
  padding_ms: number;
  fade_ms: number;
  overlap_mode?: OverlapMode;
}

export interface JobResponse {
  job_id: string;
  status: JobStatus;
  progress: number;
  stage_message: string;
  device: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
  params: JobProcessingParams;
  audio_metadata: AudioMetadata | null;
  detected_speaker_count: number;
  speakers: SpeakerTrackInfo[];
  segments: SpeakerSegment[];
  overlaps: OverlapInterval[];
  original_audio_url: string | null;
  original_peaks?: number[];
  download_all_url: string | null;
}

export interface HealthResponse {
  status: string;
  device: string;
  hf_token_configured: boolean;
  supported_extensions: string[];
}

export interface UploadOptions {
  file: File;
  speakerMode: 'auto' | 'exact';
  exactSpeakers: number;
  minSpeakers: number;
  maxSpeakers: number;
  mergeGapMs: number;
  overlapMode: OverlapMode;
}
