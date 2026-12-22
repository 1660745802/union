<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, apiDelete, apiGet, apiPatch, apiPost, apiRaw } from '../api/client.js';
import type { Attachment, Entry, ListPage, Me, Visibility } from '../api/types.js';
import { useAuthStore } from '../stores/auth.js';
import { errorMessage, useToast } from '../composables/toast.js';
import { formatWhen } from '../composables/time.js';
import VisibilityPicker from '../components/VisibilityPicker.vue';
import { useCouple } from '../composables/couple.js';
import { visibilityPolicy } from '../composables/visibility.js';
import Avatar from '../components/Avatar.vue';
import NotificationSettings from '../components/NotificationSettings.vue';
import InviteCard from '../components/InviteCard.vue';
import { readStoredThemePref, saveAndApplyThemePref, type ThemePref } from '../composables/theme.js';

const auth = useAuthStore();
const router = useRouter();
const toast = useToast();

const nickname = ref('');
const bio = ref('');
const defaultVisibility = ref<Visibility>('couple');
const { bound, loaded: coupleLoaded, refresh: refreshCouple } = useCouple();
// 默认可见性沿用同一套规则：未绑定时不能选「情侣」（与发布器/Android 一致）。
const defaultVisPolicy = computed(() => visibilityPolicy({ bound: !coupleLoaded.value || bound.value, requested: defaultVisibility.value, preference: defaultVisibility.value }));
const defaultVisHidden = computed(() => defaultVisPolicy.value.hidden);
const theme = ref<'light' | 'dark'>(
  (document.documentElement.dataset.theme as 'light' | 'dark' | undefined) ?? 'light',
);

const currentPassword = ref('');
const newPassword = ref('');
const savingProfile = ref(false);
const savingPassword = ref(false);

const trash = ref<Entry[]>([]);

async function loadTrash(): Promise<void> {
  try {
    const page = await apiGet<ListPage<Entry>>('/trash', { limit: 30 });
    trash.value = page.items;
  } catch {
    trash.value = [];
  }
}

function fill(me: Me | null): void {
  if (!me) return;
  nickname.value = me.nickname;
  bio.value = me.bio ?? '';
  defaultVisibility.value = me.default_visibility;
}

const avatarInput = ref<HTMLInputElement | null>(null);
const avatarBusy = ref(false);

async function onAvatarPicked(ev: Event): Promise<void> {
  const input = ev.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file || avatarBusy.value) return;
  if (!file.type.startsWith('image/')) {
    toast.error('头像要用图片');
    return;
  }
  avatarBusy.value = true;
  try {
    const form = new FormData();
    form.append('file', file);
    const att = await api<Attachment>('/attachments', { method: 'POST', form });
    await auth.patchMe({ avatar_attachment_uid: att.uid });
    toast.success('头像已更新');
  } catch (err) {
    toast.error(errorMessage(err, '头像没换成功'));
  } finally {
    avatarBusy.value = false;
  }
}

async function saveProfile(): Promise<void> {
  if (savingProfile.value) return;
  savingProfile.value = true;
  try {
    await auth.patchMe({
      nickname: nickname.value.trim(),
      bio: bio.value,
      default_visibility: defaultVisPolicy.value.effective,
    });
    toast.success('已保存');
  } catch (err) {
    toast.error(errorMessage(err, '没保存上，再试一次'));
  } finally {
    savingProfile.value = false;
  }
}

async function changePassword(): Promise<void> {
  if (savingPassword.value || !currentPassword.value || !newPassword.value) return;
  savingPassword.value = true;
  try {
    await apiPost('/me/password', { current_password: currentPassword.value, new_password: newPassword.value });
    currentPassword.value = '';
    newPassword.value = '';
    toast.success('密码已修改，其他设备需要重新登录');
  } catch (err) {
    toast.error(errorMessage(err, '没改成，再试一次'));
  } finally {
    savingPassword.value = false;
  }
}

async function restore(uid: string): Promise<void> {
  try {
    await apiPost(`/entries/${uid}/restore`, {});
    await loadTrash();
    toast.success('已恢复');
  } catch (err) {
    toast.error(errorMessage(err, '没恢复成功，再试一次'));
  }
}

const purgeAsk = ref<string | null>(null);

async function purge(uid: string): Promise<void> {
  purgeAsk.value = null;
  try {
    await apiDelete(`/trash/${uid}`);
    await loadTrash();
    toast.success('已彻底删除');
  } catch (err) {
    toast.error(errorMessage(err, '没删掉，再试一次'));
  }
}

const THEME_OPTS = [
  { v: 'system', label: '跟随系统' },
  { v: 'light', label: '浅色' },
  { v: 'dark', label: '深色' },
] as const;
const themePref = ref<ThemePref>(readStoredThemePref());
function setThemePref(v: ThemePref): void {
  themePref.value = v;
  theme.value = saveAndApplyThemePref(v);
}

// ---------- M2 数据导出与还原（与 Android MeScreen 同文案）----------
interface ImportResult {
  entry_count: number;
  skipped_entries: number;
  comment_count: number;
  skipped_comments: number;
  attachment_count: number;
  skipped_attachments: number;
  downgraded_to_private: number;
  preserved_public: number;
}
const MAX_IMPORT_BYTES = 50 * 1024 * 1024;
const importInput = ref<HTMLInputElement | null>(null);
const importBusy = ref(false);
const importErr = ref('');
const importSummary = ref('');

async function onImportPicked(ev: Event): Promise<void> {
  const input = ev.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file || importBusy.value) return;
  importErr.value = '';
  importSummary.value = '';
  if (file.size > MAX_IMPORT_BYTES) {
    importErr.value = '导入包不能超过 50MB';
    return;
  }
  importBusy.value = true;
  try {
    const form = new FormData();
    form.append('file', file);
    const r = await api<ImportResult>('/import', { method: 'POST', form });
    const parts = [`导入 ${r.entry_count} 页`];
    if (r.comment_count > 0) parts.push(`${r.comment_count} 条评论`);
    if (r.attachment_count > 0) parts.push(`${r.attachment_count} 个附件`);
    const notes: string[] = [];
    const skipped = r.skipped_entries + r.skipped_comments + r.skipped_attachments;
    if (skipped > 0) notes.push(`跳过重复 ${skipped} 项`);
    if (r.downgraded_to_private > 0) notes.push(`${r.downgraded_to_private} 条情侣内容已降级为仅自己可见`);
    if (r.preserved_public > 0) notes.push(`${r.preserved_public} 条公开内容保持公开`);
    importSummary.value = notes.length ? `已${parts.join('、')}（${notes.join('，')}）。` : `已${parts.join('、')}。`;
    toast.success('备份已还原');
  } catch (e) {
    importErr.value = errorMessage(e, '导入失败，请确认是并集导出的 zip 包');
  } finally {
    importBusy.value = false;
  }
}
const exportBusy = ref(false);
const exportErr = ref('');
const exported = ref(false);
const cooldownUntil = ref(0);
const tick = ref(Date.now());
let timer: number | undefined;

const cooldownLabel = computed(() => {
  const left = cooldownUntil.value - tick.value;
  if (left <= 0) return '';
  return `${Math.ceil(left / 60000)} 分钟后可再导出`;
});

/** 响应头里的文件名优先，拿不到就用日期兜底 */
function filenameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const m = /filename\*?=(?:UTF-8''|")?([^";]+)"?/i.exec(header);
  return m && m[1] ? decodeURIComponent(m[1]) : null;
}

async function exportData(): Promise<void> {
  if (exportBusy.value || cooldownUntil.value > Date.now()) return;
  exportBusy.value = true;
  exportErr.value = '';
  try {
    const res = await apiRaw('/export');
    if (res.status === 429) {
      const retryAfter = Number(res.headers.get('retry-after') ?? '0');
      cooldownUntil.value = Date.now() + (retryAfter > 0 ? retryAfter : 600) * 1000;
      return;
    }
    if (!res.ok) throw new Error(`导出失败（HTTP ${res.status}）`);
    const blob = await res.blob();
    const name =
      filenameFromDisposition(res.headers.get('content-disposition')) ??
      `union-export-${new Date().toISOString().slice(0, 10)}.zip`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    exported.value = true;
    toast.success('已导出');
  } catch (e) {
    exportErr.value = errorMessage(e, '导出失败，请稍后再试');
  } finally {
    exportBusy.value = false;
  }
}

async function logout(): Promise<void> {
  await auth.logout();
  void router.replace('/login');
}

onMounted(async () => {
  timer = window.setInterval(() => { tick.value = Date.now(); }, 30_000);
  fill(auth.user);
  if (!auth.user) await auth.refreshMe().catch(() => undefined);
  fill(auth.user);
  await refreshCouple();
  defaultVisibility.value = defaultVisPolicy.value.effective;
  await loadTrash();
});

onBeforeUnmount(() => { if (timer) window.clearInterval(timer); });
</script>

<template>
  <div class="page">
    <h1 class="h">我</h1>

    <section class="card section">
      <div class="person">
        <button class="avatar-btn" type="button" :disabled="avatarBusy" aria-label="更换头像" @click="avatarInput?.click()">
          <Avatar :name="auth.user?.nickname ?? '?'" :uid="auth.user?.avatar_attachment_uid" :seed="auth.user?.username ?? 'x'" :size="46" />
        </button>
        <input ref="avatarInput" type="file" accept="image/*" class="sr-only" @change="onAvatarPicked" />
        <div>
          <div class="name">{{ auth.user?.nickname }}</div>
          <div class="muted sub">@{{ auth.user?.username }} · {{ auth.user?.role === 'admin' ? '管理员' : '成员' }}</div>
        </div>
        <span class="spacer" />
        <button class="btn" type="button" :disabled="avatarBusy" @click="avatarInput?.click()">
          {{ avatarBusy ? '上传中…' : '换头像' }}
        </button>
      </div>
      <div class="seg fill" role="radiogroup" aria-label="外观">
        <button v-for="o in THEME_OPTS" :key="o.v" type="button" role="radio" class="seg-btn" :aria-checked="themePref === o.v" :class="{ on: themePref === o.v }" @click="setThemePref(o.v)">{{ o.label }}</button>
      </div>

      <label class="label" for="me-nickname">昵称</label>
      <input id="me-nickname" v-model="nickname" class="field" maxlength="32" />
      <label class="label" for="me-bio">简介</label>
      <textarea id="me-bio" v-model="bio" class="field area" rows="2" maxlength="200" />
      <span class="label">默认谁能看到</span>
      <VisibilityPicker v-model="defaultVisibility" compact :hidden="defaultVisHidden" />
      <div class="row">
        <button class="btn btn-primary" type="button" :disabled="savingProfile" @click="saveProfile">保存资料</button>
        <router-link v-if="auth.user?.role === 'admin'" class="btn" to="/admin">管理</router-link>
      </div>
    </section>

    <section class="card section">
      <RouterLink to="/connections" class="row-link">
        <span class="t">绑定与屏蔽</span>
        <span class="muted">绑定情侣、查看屏蔽的人 ›</span>
      </RouterLink>
      <RouterLink to="/me/import-photos" class="row-link">
        <span class="t">旧照片导入</span>
        <span class="muted">按拍摄日期把从前的照片归档进时间线 ›</span>
      </RouterLink>
    </section>
    <InviteCard v-if="auth.status?.registration_mode === 'invite'" />
    <NotificationSettings />
    <section class="card section">
      <h2 class="t">数据导出与还原</h2>
      <p class="muted sub">导出你写过的全部一页、评论与附件为 zip（不含他人内容，每 10 分钟一次）；也可从之前的备份包还原，已存在的内容会自动跳过。</p>
      <div class="row">
        <button class="btn" type="button" :disabled="exportBusy || importBusy || !!cooldownLabel" @click="exportData">
          {{ exportBusy ? '正在打包导出…' : cooldownLabel || (exported ? '再次导出' : '导出为 zip') }}
        </button>
        <input ref="importInput" type="file" accept=".zip,application/zip" class="sr-only" @change="onImportPicked" />
        <button class="btn" type="button" :disabled="importBusy || exportBusy" @click="importInput?.click()">
          {{ importBusy ? '正在导入…' : '导入备份 zip' }}
        </button>
      </div>
      <p v-if="exportErr" class="muted sub" role="alert">{{ exportErr }}</p>
      <p v-if="importErr" class="muted sub" role="alert">{{ importErr }}</p>
      <p v-if="importSummary" class="muted sub" role="status">{{ importSummary }}</p>
    </section>

    <section class="card section">
      <h2 class="t">改密码</h2>
      <input v-model="currentPassword" class="field" type="password" aria-label="当前密码" placeholder="当前密码" autocomplete="current-password" />
      <input v-model="newPassword" class="field" type="password" aria-label="新密码（至少 8 位）" placeholder="新密码（至少 8 位）" autocomplete="new-password" />
      <button class="btn" type="button" :disabled="savingPassword || !currentPassword || !newPassword" @click="changePassword">修改密码</button>
    </section>

    <section class="card section">
      <div class="trash-head">
        <h2 class="t">回收站</h2>
        <span v-if="trash.length" class="muted sub">{{ trash.length }} 条</span>
      </div>
      <p v-if="!trash.length" class="muted sub">回收站是空的</p>
      <div v-for="e in trash" :key="e.uid" class="trash-item">
        <p class="trash-text">{{ e.content || '（无正文）' }}</p>
        <div class="trash-meta">
          <span class="muted sub">{{ formatWhen(e.occurred_at) }}</span>
          <span class="spacer" />
          <button class="btn btn-ghost" type="button" @click="restore(e.uid)">恢复</button>
          <template v-if="purgeAsk === e.uid">
            <span class="muted sub" role="alert">删除后无法恢复</span>
            <button class="btn btn-ghost" type="button" @click="purgeAsk = null">取消</button>
            <button class="btn btn-ghost danger-text" type="button" @click="purge(e.uid)">确定删除</button>
          </template>
          <button v-else class="btn btn-ghost" type="button" @click="purgeAsk = e.uid">彻底删除</button>
        </div>
      </div>
    </section>

    <button class="btn btn-logout" type="button" @click="logout">退出登录</button>
  </div>
</template>

<style scoped>
.btn-logout {
  margin-top: var(--sp-24);
  color: #b3402a;
  border: 1px solid #b3402a;
  background: transparent;
}
:root[data-theme='dark'] .btn-logout {
  color: #f07566;
  border-color: #f07566;
}
.page {
  max-width: 620px;
  margin: 0 auto;
  padding: var(--sp-16) var(--sp-14) var(--sp-30);
  display: flex;
  flex-direction: column;
  gap: var(--sp-12);
}
.trash-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--sp-8);
}

.section {
  padding: var(--sp-14);
  display: flex;
  flex-direction: column;
  gap: var(--sp-8);
}
.t {
  font-size: var(--fs-15);
  margin: 0;
}
.person {
  display: flex;
  align-items: center;
  gap: var(--sp-10);
  margin-bottom: var(--sp-4);
}
/* 头像即入口：整块 44px 点击区，键盘可达（button 语义） */
.avatar-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 44px;
  min-height: 44px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  cursor: pointer;
}
.avatar-btn:disabled {
  cursor: default;
  opacity: 0.6;
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
.name {
  font-weight: 600;
}
.sub {
  font-size: var(--fs-caption);
}
.spacer {
  flex: 1;
}
.label {
  margin-top: var(--sp-6);
}
.area {
  resize: none;
  min-height: 56px;
}
.row {
  display: flex;
  gap: var(--sp-8);
  flex-wrap: wrap;
}
.trash-item {
  border-top: 1px solid var(--color-line);
  padding-top: var(--sp-10);
  display: flex;
  flex-direction: column;
  gap: var(--sp-6);
}
.trash-text {
  margin: 0;
  font-size: var(--fs-body-s);
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 72px;
  overflow: hidden;
}
.trash-meta {
  display: flex;
  align-items: center;
  gap: var(--sp-6);
}
.row-link {
  display: flex;
  justify-content: space-between;
  align-items: center;
  min-height: 44px;
  color: inherit;
  text-decoration: none;
}
</style>
