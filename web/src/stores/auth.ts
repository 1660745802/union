import { defineStore } from 'pinia';
import { api, ApiError, setOnSessionInvalid, tokenStore } from '../api/client.js';
import { clearMediaCache } from '../composables/media.js';
import type { AuthResult, Me, SetupStatus, Visibility } from '../api/types.js';

interface AuthState {
  user: Me | null;
  ready: boolean;
  status: SetupStatus | null;
}

export const useAuthStore = defineStore('auth', {
  state: (): AuthState => ({
    user: null,
    ready: false,
    status: null,
  }),
  getters: {
    isAuthed: (s) => s.user !== null,
    isAdmin: (s) => s.user?.role === 'admin',
  },
  actions: {
    async bootstrap(): Promise<void> {
      setOnSessionInvalid(() => {
        clearMediaCache();
        this.user = null;
      });
      if (this.ready) return;
      this.status = await api<SetupStatus>('/setup/status', { auth: false }).catch(() => null);
      if (tokenStore.access) {
        try {
          this.user = await api<Me>('/me');
          tokenStore.rememberUser(this.user);
        } catch (err) {
          // 只有明确 401/403 才清登录态；服务重启、断网、5xx 保留 token 并用本地缓存的用户信息
          if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
            tokenStore.clear();
            this.user = null;
          } else {
            this.user = tokenStore.cachedUser<Me>();
          }
        }
      }
      this.ready = true;
    },
    async refreshMe(): Promise<void> {
      this.user = await api<Me>('/me');
      tokenStore.rememberUser(this.user);
    },
    async login(username: string, password: string): Promise<void> {
      const res = await api<AuthResult>('/auth/login', { method: 'POST', body: { username, password }, auth: false });
      tokenStore.set(res.tokens);
      this.user = res.user;
      tokenStore.rememberUser(res.user);
    },
    async register(input: { username: string; password: string; nickname?: string; invite_code?: string }): Promise<void> {
      const res = await api<AuthResult>('/auth/register', { method: 'POST', body: input, auth: false });
      tokenStore.set(res.tokens);
      this.user = res.user;
      tokenStore.rememberUser(res.user);
    },
    async setup(input: { username: string; password: string; nickname?: string }): Promise<void> {
      const res = await api<AuthResult>('/setup', { method: 'POST', body: input, auth: false });
      tokenStore.set(res.tokens);
      this.user = res.user;
      tokenStore.rememberUser(res.user);
    },
    async logout(): Promise<void> {
      const refresh = tokenStore.refresh;
      if (refresh) {
        await api('/auth/logout', { method: 'POST', body: { refresh_token: refresh } }).catch(() => undefined);
      }
      tokenStore.clear();
      clearMediaCache();
      this.user = null;
    },
    async patchMe(input: { nickname?: string; bio?: string; avatar_attachment_uid?: string | null; default_visibility?: Visibility; solo_mode?: boolean }): Promise<void> {
      this.user = await api<Me>('/me', { method: 'PATCH', body: input });
      tokenStore.rememberUser(this.user);
    },
  },
});
