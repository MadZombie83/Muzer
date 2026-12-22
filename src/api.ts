import type {
  AppSettings,
  AudioJobResponse,
  CatalogOpenResponse,
  CatalogResponse,
  ConvertEntry,
  ConvertFormatKey,
  ConvertJobResponse,
  ExportEntry,
  ExportJobResponse,
  Health,
  HistoryResponse,
  HistoryRun,
  LookupResponse,
  PreferenceRequest,
  ScanStatusResponse,
  SavedChoices,
  TapeAnalysis,
} from './types';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, options);
  } catch {
    throw new ApiError('Muzer could not reach its local server. Make sure the app is still running, then try again.', 0);
  }
  let data: unknown = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    data = await response.json().catch(() => null);
  }
  if (!response.ok) {
    const message = data && typeof data === 'object' && 'error' in data ? String((data as { error: unknown }).error) : `Request failed (HTTP ${response.status}).`;
    throw new ApiError(message, response.status);
  }
  return data as T;
}

export interface LookupParams {
  q?: string;
  title?: string;
  artist?: string;
  album?: string;
  duration?: number | null;
  manual?: boolean;
}

export const api = {
  health(): Promise<Health> {
    return request<Health>('/api/health');
  },
  getSettings(): Promise<AppSettings> {
    return request<AppSettings>('/api/settings');
  },
  saveSettings(settings: AppSettings): Promise<AppSettings> {
    return request<AppSettings>('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    });
  },
  startScan(body: { path?: string; paths?: string[]; demo?: boolean }): Promise<{ scanId: string }> {
    return request<{ scanId: string }>('/api/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  },
  getScan(scanId: string, signal?: AbortSignal): Promise<ScanStatusResponse> {
    return request<ScanStatusResponse>(`/api/scans/${encodeURIComponent(scanId)}`, { signal });
  },
  getCatalog(): Promise<CatalogResponse> {
    return request<CatalogResponse>('/api/catalog');
  },
  openCatalog(): Promise<CatalogOpenResponse> {
    return request<CatalogOpenResponse>('/api/catalog/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
  },
  savePreference(scanId: string, body: PreferenceRequest): Promise<{ ok: boolean; choices: SavedChoices }> {
    return request<{ ok: boolean; choices: SavedChoices }>(`/api/scans/${encodeURIComponent(scanId)}/preferences`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  },
  lookup(params: LookupParams, signal?: AbortSignal): Promise<LookupResponse> {
    const search = new URLSearchParams();
    if (params.q) search.set('q', params.q);
    if (params.title) search.set('title', params.title);
    if (params.artist) search.set('artist', params.artist);
    if (params.album) search.set('album', params.album);
    if (params.duration) search.set('duration', String(params.duration));
    if (params.manual) search.set('manual', '1');
    return request<LookupResponse>(`/api/lookup?${search.toString()}`, { signal });
  },
  analyzeTape(
    scanId: string,
    trackId: string,
    body: { sensitivity?: number; minGap?: number; minTrack?: number },
    signal?: AbortSignal,
  ): Promise<TapeAnalysis> {
    return request<TapeAnalysis>(`/api/scans/${encodeURIComponent(scanId)}/tape/${encodeURIComponent(trackId)}/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
  },
  startExport(scanId: string, body: { outputDir?: string; organize: boolean; entries: ExportEntry[] }): Promise<{ jobId: string }> {
    return request<{ jobId: string }>(`/api/scans/${encodeURIComponent(scanId)}/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  },
  getExportJob(jobId: string, signal?: AbortSignal): Promise<ExportJobResponse> {
    return request<ExportJobResponse>(`/api/export-jobs/${encodeURIComponent(jobId)}`, { signal });
  },
  analyzeAudio(scanId: string, trackIds?: string[]): Promise<{ jobId: string }> {
    return request<{ jobId: string }>(`/api/scans/${encodeURIComponent(scanId)}/audio/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(trackIds ? { trackIds } : {}),
    });
  },
  getAudioJob(jobId: string, signal?: AbortSignal): Promise<AudioJobResponse> {
    return request<AudioJobResponse>(`/api/audio-jobs/${encodeURIComponent(jobId)}`, { signal });
  },
  startConvert(scanId: string, body: { format: ConvertFormatKey; outputDir?: string; entries: ConvertEntry[] }): Promise<{ jobId: string }> {
    return request<{ jobId: string }>(`/api/scans/${encodeURIComponent(scanId)}/convert`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  },
  getConvertJob(jobId: string, signal?: AbortSignal): Promise<ConvertJobResponse> {
    return request<ConvertJobResponse>(`/api/convert-jobs/${encodeURIComponent(jobId)}`, { signal });
  },
  getHistory(): Promise<HistoryResponse> {
    return request<HistoryResponse>('/api/history');
  },
  undoRun(runId: string, recoveryDir?: string): Promise<{ ok: boolean; run: HistoryRun; recoveredTo: string }> {
    return request<{ ok: boolean; run: HistoryRun; recoveredTo: string }>(`/api/history/runs/${encodeURIComponent(runId)}/undo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(recoveryDir ? { recoveryDir } : {}),
    });
  },
  pickFolder(purpose: 'music' | 'output' | 'recovery' = 'music'): Promise<{ cancelled: boolean; path: string }> {
    if (window.muzerDesktop) return window.muzerDesktop.pickFolder(purpose);
    return request<{ cancelled: boolean; path: string }>('/api/pick-folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ purpose }),
    });
  },
  openFolder(path: string): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>('/api/open-folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    });
  },
};
