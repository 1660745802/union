import { api, apiDelete, apiGet, apiPost, apiPut, apiRaw } from './client';

export interface Miniapp {
  uid: string;
  slug: string;
  name: string;
  version: string;
  icon: string;
  category: string;
  mode: 'solo' | 'async' | 'realtime' | 'same-screen';
  orientation: string;
  capabilities: string[];
  size_bytes: number;
  installed_at: number;
  enabled?: boolean;
  prev_version?: string | null;
}

export interface MiniappVersion {
  version: string;
  sha256: string;
  size_bytes: number;
  installed_at: number;
  current: boolean;
}

export interface MiniappDetail {
  app: Miniapp;
  manifest: Record<string, unknown>;
  scope: { couple: boolean };
}

export const miniappsApi = {
  list: (includeDisabled = false) =>
    apiGet<{ items: Miniapp[] }>('/miniapps', includeDisabled ? { all: '1' } : undefined).then((r) => r.items),
  detail: (slug: string) => apiGet<MiniappDetail>(`/miniapps/${slug}`),
  setEnabled: (slug: string, enabled: boolean) => apiPost<Miniapp>(`/miniapps/${slug}/enabled`, { enabled }),
  versions: (slug: string) => apiGet<{ items: MiniappVersion[] }>(`/miniapps/${slug}/versions`).then((r) => r.items),
  rollback: (slug: string, version?: string) => apiPost<Miniapp>(`/miniapps/${slug}/rollback`, version ? { version } : {}),
  revokeGrant: (slug: string, capability: string) => apiDelete<{ capability: string; revoked: boolean }>(`/miniapps/${slug}/grants/${encodeURIComponent(capability)}`),
  stateGet: (slug: string) =>
    apiGet<{ state: Record<string, { value: string; rev: number }> }>(`/miniapps/${slug}/state`).then((r) => r.state),
  stateSet: (slug: string, key: string, value: string, expectedRev: number | null) =>
    apiPut<{ key: string; rev: number }>(`/miniapps/${slug}/state`, { key, value, expected_rev: expectedRev }),
  stateClear: (slug: string) => api<{ cleared: number }>(`/miniapps/${slug}/state`, { method: 'DELETE' }),
  scoreSubmit: (slug: string, score: number, meta: Record<string, unknown> | null) =>
    apiPost<{ score: number; best: number }>(`/miniapps/${slug}/scores`, { score, meta }),
  scoreList: (slug: string, limit = 20) =>
    apiGet<{ items: Array<{ username: string; nickname: string; score: number; created_at: number }> }>(
      `/miniapps/${slug}/scores?limit=${limit}`,
    ).then((r) => r.items),
  grant: (slug: string, capability: string) =>
    apiPost<{ capability: string }>(`/miniapps/${slug}/grants`, { capability }),
  grants: (slug: string) => apiGet<{ capabilities: string[] }>(`/miniapps/${slug}/grants`).then((r) => r.capabilities),
  photosRandom: (slug: string, count = 1) =>
    apiGet<{ items: Array<{ uid: string; url: string; width: number | null; height: number | null; created_at: number }> }>(
      `/miniapps/${slug}/photos/random?count=${count}`,
    ).then((r) => r.items),
  timelinePost: (slug: string, content: string, attachmentUids: string[] = []) =>
    apiPost<{ uid: string }>(`/miniapps/${slug}/timeline`, { content, attachment_uids: attachmentUids }),
  publish: (slug: string, payload: unknown) => apiPost<{ delivered: number }>(`/miniapps/${slug}/events`, { payload }),
  presence: (slug: string) => apiGet<{ count: number }>(`/miniapps/${slug}/presence`).then((r) => r.count),
};

/** 管理员上传小应用包（zip / 单 html）。 */
export async function installMiniapp(file: File): Promise<Miniapp> {
  const form = new FormData();
  form.append('file', file);
  return api<Miniapp>('/miniapps/install', { method: 'POST', form });
}

/**
 * 实时通道：fetch 流式读 SSE（EventSource 不能带 Authorization）。
 * 返回关闭函数；断线自动重连，最多 5 次。
 */
export function openMiniappEvents(
  slug: string,
  onEvent: (ev: { type: string; payload?: unknown; count?: number; from?: number }) => void,
): () => void {
  let closed = false;
  let attempt = 0;
  let controller: AbortController | null = null;
  let timer: number | null = null;

  const connect = async () => {
    if (closed) return;
    controller = new AbortController();
    try {
      const res = await apiRaw(`/miniapps/${slug}/events`, {
        headers: { accept: 'text/event-stream' },
        signal: controller.signal,
      });
      if (!res.ok || !res.body) throw new Error(`sse ${res.status}`);
      attempt = 0;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() ?? '';
        for (const part of parts) {
          const line = part.split('\n').find((l) => l.startsWith('data:'));
          if (!line) continue;
          try {
            onEvent(JSON.parse(line.slice(5).trim()));
          } catch {
            /* 忽略坏帧 */
          }
        }
      }
      throw new Error('stream closed');
    } catch (err) {
      if (closed) return;
      attempt += 1;
      if (attempt > 5) return;
      timer = window.setTimeout(connect, Math.min(1000 * attempt, 5000));
    }
  };
  void connect();
  return () => {
    closed = true;
    controller?.abort();
    if (timer) window.clearTimeout(timer);
  };
}
