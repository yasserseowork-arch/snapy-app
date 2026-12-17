export type MediaKind = 'video' | 'audio';

export type MediaCategory = 'all' | 'music' | 'video' | 'podcast' | 'nature';

export type ExtractionEngine = 'direct' | 'ytdlp' | 'cobalt';

export interface FormatOption {
  id: string;
  label: string;
  subLabel: string;
  kind: MediaKind;
  format: 'mp3' | 'm4a' | 'mp4';
  quality: '128k' | '320k' | '192k' | '360p' | '480p' | '720p' | '1080p' | 'original';
  estimatedSizeMB?: number;
  engine?: ExtractionEngine;
  directUrl?: string;
}

export interface MediaItem {
  id: string;
  title: string;
  author: string;
  thumbnail: string;
  durationSec: number;
  source: string;
  category: Exclude<MediaCategory, 'all'>;
  kind: MediaKind;
  streamUrl: string;
  pageUrl?: string;
  formats: FormatOption[];
  isOffline?: boolean;
  engine?: ExtractionEngine;
}

export interface AnalyzeResponse {
  supported: boolean;
  previewOnly?: boolean;
  needsCookies?: boolean;
  reason?: string;
  item?: MediaItem;
}

export type DownloadStatus = 'queued' | 'downloading' | 'converting' | 'completed' | 'error';

export interface DownloadTask {
  id: string;
  mediaId: string;
  title: string;
  author: string;
  thumbnail: string;
  durationSec: number;
  format: FormatOption;
  status: DownloadStatus;
  progress: number;
  downloadedBytes: number;
  totalBytes: number;
  createdAt: number;
  errorMessage?: string;
  mimeType: string;
  fileName: string;
}

export type AppLanguage = 'ar' | 'en';
export type ThemeMode = 'dark' | 'light';
export type NavTab = 'home' | 'downloads' | 'converter';
