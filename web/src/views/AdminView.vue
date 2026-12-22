<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api, apiDelete, apiGet, apiPost } from '../api/client.js';
import { installMiniapp, miniappsApi, type Miniapp, type MiniappVersion } from '../api/miniapps.js';
import { useAuthStore } from '../stores/auth.js';
import { errorMessage, useToast } from '../composables/toast.js';
import Avatar from '../components/Avatar.vue';
import AdminHelper from '../components/AdminHelper.vue';

interface InviteRow {
  id: number;
  code: string;
  note: string | null;
  created_by_username: string | null;
  used_by_username: string | null;
  expires_at: number | null;
  created_at: number;
  used_at: number | null;
}

interface AdminUser {
  uid: string;
  username: string;
  nickname: string;
  role: string;
  status: string;
}

interface AppReleaseRow {
  id: number;
  version_code: number;
  version_name: string;
  notes: string;
  size: number;
  sha256: string;
  disabled: boolean;
  created_at: number;
}

const auth = useAuthStore();
const toast = useToast();
const invites = ref<InviteRow[]>([]);
const users = ref<AdminUser[]>([]);
const releases = ref<AppReleaseRow[]>([]);
const note = ref('');
const busy = ref(false);
const apps = ref<Miniapp[]>([]);
const installing = ref(false);
const installInput = ref<HTMLInputElement | null>(null);
const versionsFor = ref<string | null>(null);
const versions = ref<MiniappVersion[]>([]);
const versionsLoading = ref(false);

// Android 安装包发布
const relCode = ref('');
const relName = ref('');
const relNotes = ref('');
const relFile = ref<File | null>(null);
const relUploading = ref(false);
const relFileInput = ref<HTMLInputElement | null>(null);

async function load(): Promise<void> {
  try {
    const [i, u, a, r] = await Promise.all([
      apiGet<InviteRow[]>('/admin/invites'),
      apiGet<AdminUser[]>('/admin/users'),
      miniappsApi.list(true).catch(() => []),
      apiGet<{ items: AppReleaseRow[] }>('/admin/releases').then((x) => x.items).catch(() => []),
    ]);
    invites.value = i;
    users.value = u;
    apps.value = a;
    releases.value = r;
  } catch (err) {
    toast.error(errorMessage(err, '加载失败'));
  }
}

async function onInstallFile(ev: Event): Promise<void> {
  const input = ev.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  installing.value = true;
  try {
    const app = await installMiniapp(file);
    toast.success(`已安装 ${app.name} v${app.version}`);
    await load();
  } catch (err) {
    toast.error(errorMessage(err, '安装失败'));
  } finally {
    installing.value = false;
    input.value = '';
  }
}

async function toggleApp(app: Miniapp): Promise<void> {
  if (busy.value) return;
  const next = app.enabled === false;
  await act(() => miniappsApi.setEnabled(app.slug, next), next ? `已上架 ${app.name}` : `已下架 ${app.name}`);
}

async function openVersions(slug: string): Promise<void> {
  if (versionsFor.value === slug) {
    versionsFor.value = null;
    versions.value = [];
    return;
  }
  versionsFor.value = slug;
  versionsLoading.value = true;
  try {
    versions.value = await miniappsApi.versions(slug);
  } catch (err) {
    toast.error(errorMessage(err, '历史版本加载失败'));
    versionsFor.value = null;
  } finally {
    versionsLoading.value = false;
  }
}

async function rollback(slug: string, version: string): Promise<void> {
  if (!window.confirm(`确定把 ${slug} 回滚到 v${version} 吗？`)) return;
  await act(async () => {
    await miniappsApi.rollback(slug, version);
    versions.value = await miniappsApi.versions(slug);
  }, `已回滚到 v${version}`);
}

function onPickApk(ev: Event): void {
  const input = ev.target as HTMLInputElement;
  relFile.value = input.files?.[0] ?? null;
}

async function uploadRelease(): Promise<void> {
  if (relUploading.value || !relFile.value) return;
  const code = Number(relCode.value);
  if (!Number.isInteger(code) || code < 1) {
    toast.error('请填写正整数版本号（versionCode）');
    return;
  }
  const name = relName.value.trim();
  if (!name) {
    toast.error('请填写版本名（如 1.2.0）');
    return;
  }
  relUploading.value = true;
  try {
    const form = new FormData();
    form.append('version_code', String(code));
    form.append('version_name', name);
    form.append('notes', relNotes.value.trim());
    form.append('apk', relFile.value);
    await api('/admin/releases', { method: 'POST', form });
    relCode.value = '';
    relName.value = '';
    relNotes.value = '';
    relFile.value = null;
    if (relFileInput.value) relFileInput.value.value = '';
    toast.success(`已发布 Android v${name}`);
    await load();
  } catch (err) {
    toast.error(errorMessage(err, '上传安装包失败'));
  } finally {
    relUploading.value = false;
  }
}

async function createInvite(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  try {
    await apiPost('/admin/invites', { note: note.value.trim() || undefined });
    note.value = '';
    await load();
    toast.success('邀请码已生成');
  } catch (err) {
    toast.error(errorMessage(err, '生成失败'));
  } finally {
    busy.value = false;
  }
}

async function act(fn: () => Promise<unknown>, ok: string): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  try {
    await fn();
    await load();
    toast.success(ok);
  } catch (err) {
    toast.error(errorMessage(err, '操作失败'));
  } finally {
    busy.value = false;
  }
}

const resetFor = ref<string | null>(null);
const resetPw = ref('');

function startReset(u: AdminUser): void {
  resetFor.value = u.uid;
  resetPw.value = '';
}

function submitReset(u: AdminUser): void {
  const next = resetPw.value;
  if (next.length < 8) {
    toast.error('新密码至少 8 位');
    return;
  }
  resetFor.value = null;
  resetPw.value = '';
  void act(() => apiPost(`/admin/users/${u.uid}/reset-password`, { new_password: next }), '密码已重置');
}

function fmtSize(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

onMounted(load);
</script>

<template>
  <div class="page">
    <h1 class="h">管理</h1>

    <section class="card section">
      <h2 class="t">邀请码</h2>
      <div class="row">
        <input v-model="note" class="field grow" placeholder="备注（给谁用）" />
        <button class="btn btn-primary" type="button" :disabled="busy" @click="createInvite">生成</button>
      </div>
      <p v-if="!invites.length" class="muted sub">还没有邀请码</p>
      <div v-for="i in invites" :key="i.id" class="invite">
        <code class="code">{{ i.code }}</code>
        <span class="muted sub">
          {{ i.used_at ? '已使用' : '未使用' }}
          <template v-if="i.note">· {{ i.note }}</template>
        </span>
        <span class="spacer" />
        <button class="btn btn-ghost" type="button" :disabled="busy" @click="act(() => apiDelete(`/admin/invites/${i.id}`), '已删除')">删除</button>
      </div>
    </section>

    <section class="card section">
      <h2 class="t">小应用</h2>
      <div class="row">
        <input ref="installInput" type="file" accept=".zip,.html,.htm" class="hidden" @change="onInstallFile" />
        <button class="btn btn-primary" type="button" :disabled="installing" @click="installInput?.click()">
          {{ installing ? '添加中…' : '添加小应用' }}
        </button>
        <span class="muted sub">支持 .zip 或单个 .html 文件</span>
      </div>
      <p v-if="!apps.length" class="muted sub">还没有添加小应用</p>
      <div v-for="a in apps" :key="a.uid" class="app-block">
        <div class="invite">
          <div class="min-w-0 flex-1">
            <p class="truncate font-bold">{{ a.name }} <span class="muted sub">v{{ a.version }}</span></p>
            <p class="muted sub">
              {{ a.slug }} · {{ a.capabilities.length }} 项权限
            </p>
          </div>
          <RouterLink :to="`/play/${a.slug}`" class="btn btn-ghost" type="button">试玩</RouterLink>
          <button class="btn btn-ghost" type="button" :disabled="busy" @click="openVersions(a.slug)">
            {{ versionsFor === a.slug ? '收起版本' : '历史版本' }}
          </button>
          <button class="btn btn-ghost" type="button" :disabled="busy" @click="toggleApp(a)">
            {{ a.enabled === false ? '上架' : '下架' }}
          </button>
        </div>
        <div v-if="versionsFor === a.slug" class="ver-list">
          <p v-if="versionsLoading" class="muted sub">正在读取历史版本…</p>
          <p v-else-if="!versions.length" class="muted sub">没有历史版本记录</p>
          <div v-for="v in versions" :key="v.sha256" class="invite">
            <span class="sub">v{{ v.version }} · {{ fmtSize(v.size_bytes) }} <template v-if="v.current">（当前）</template></span>
            <span class="spacer" />
            <button v-if="!v.current" class="btn btn-ghost" type="button" :disabled="busy" @click="rollback(a.slug, v.version)">回滚到此版</button>
          </div>
        </div>
      </div>
    </section>

    <section class="card section">
      <h2 class="t">Android 客户端发布</h2>
      <div class="rel-form">
        <div class="row">
          <input v-model="relCode" class="field" type="number" min="1" placeholder="版本号 (versionCode)" aria-label="版本号" />
          <input v-model="relName" class="field grow" type="text" placeholder="版本名（如 1.2.0）" aria-label="版本名" />
        </div>
        <input v-model="relNotes" class="field" type="text" placeholder="更新说明（可选）" aria-label="更新说明" />
        <div class="row">
          <input ref="relFileInput" type="file" accept=".apk,application/vnd.android.package-archive" class="hidden" @change="onPickApk" />
          <button class="btn" type="button" @click="relFileInput?.click()">
            {{ relFile ? relFile.name : '选择 .apk 文件' }}
          </button>
          <button class="btn btn-primary" type="button" :disabled="relUploading || !relFile" @click="uploadRelease">
            {{ relUploading ? '上传中…' : '发布新版本' }}
          </button>
        </div>
      </div>
      <p v-if="!releases.length" class="muted sub">还没有发布过 Android 安装包</p>
      <div v-for="r in releases" :key="r.id" class="invite">
        <div class="min-w-0 flex-1">
          <p class="u-name">v{{ r.version_name }} <span class="muted sub">({{ r.version_code }}) · {{ fmtSize(r.size) }}</span></p>
          <p v-if="r.notes" class="muted sub">{{ r.notes }}</p>
        </div>
        <span v-if="r.disabled" class="muted sub">已停用</span>
        <button v-else class="btn btn-ghost" type="button" :disabled="busy" @click="act(() => apiPost(`/admin/releases/${r.id}/disable`, {}), '已停用该版本')">停用</button>
      </div>
    </section>

    <AdminHelper />

    <section class="card section">
      <h2 class="t">用户</h2>
      <div v-for="u in users" :key="u.uid" class="user">
        <Avatar :name="u.nickname" :seed="u.username" :size="32" />
        <div class="u-body">
          <div class="u-name">{{ u.nickname }} <span class="muted">@{{ u.username }}</span></div>
          <div class="muted sub">{{ u.role === 'admin' ? '管理员' : u.role === 'bot' ? '小助手' : '成员' }} · {{ u.status === 'active' ? '正常' : '已停用' }}</div>
        </div>
        <template v-if="u.username !== auth.user?.username && u.role !== 'bot'">
          <button class="btn btn-ghost" type="button" :disabled="busy" @click="act(() => apiPost(`/admin/users/${u.uid}/status`, { status: u.status === 'active' ? 'disabled' : 'active' }), '已改状态')">
            {{ u.status === 'active' ? '停用' : '启用' }}
          </button>
          <button class="btn btn-ghost" type="button" :disabled="busy" @click="startReset(u)">重置密码</button>
        </template>
        <form v-if="resetFor === u.uid" class="reset-row" @submit.prevent="submitReset(u)">
          <input v-model="resetPw" class="field" type="password" autocomplete="new-password" :aria-label="`给 @${u.username} 设置新密码（至少 8 位）`" placeholder="新密码（至少 8 位）" />
          <button class="btn btn-primary" type="submit">确定</button>
          <button class="btn btn-ghost" type="button" @click="resetFor = null">取消</button>
        </form>
      </div>
    </section>
  </div>
</template>

<style scoped>
.page {
  max-width: 620px;
  margin: 0 auto;
  padding: var(--sp-16) var(--sp-14) var(--sp-30);
  display: flex;
  flex-direction: column;
  gap: var(--sp-12);
}
.section {
  padding: var(--sp-14);
  display: flex;
  flex-direction: column;
  gap: var(--sp-10);
}
.t {
  font-size: var(--fs-15);
  margin: 0;
}
.row {
  display: flex;
  gap: var(--sp-8);
  flex-wrap: wrap;
}
.rel-form {
  display: flex;
  flex-direction: column;
  gap: var(--sp-8);
}
.app-block {
  display: flex;
  flex-direction: column;
  gap: var(--sp-6);
}
.ver-list {
  padding: var(--sp-8) var(--sp-12);
  border-radius: var(--r-in);
  background: var(--color-sunken);
  display: flex;
  flex-direction: column;
  gap: var(--sp-6);
}
.grow {
  flex: 1;
}
.invite {
  display: flex;
  align-items: center;
  gap: var(--sp-8);
  flex-wrap: wrap;
}
.code {
  font-family: var(--font-mono);
  font-size: var(--fs-13);
  background: var(--color-paper-2);
  padding: var(--sp-4) var(--sp-8);
  border-radius: 6px;
}
.sub {
  font-size: var(--fs-caption);
}
.spacer {
  flex: 1;
}
.user {
  display: flex;
  align-items: center;
  gap: var(--sp-8);
  flex-wrap: wrap;
}
.u-body {
  flex: 1;
  min-width: 140px;
}
.u-name {
  font-size: var(--fs-body-s);
  font-weight: 600;
}
</style>
