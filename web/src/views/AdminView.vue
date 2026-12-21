<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { apiDelete, apiGet, apiPost } from '../api/client.js';
import { installMiniapp, miniappsApi, type Miniapp } from '../api/miniapps.js';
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

const auth = useAuthStore();
const toast = useToast();
const invites = ref<InviteRow[]>([]);
const users = ref<AdminUser[]>([]);
const note = ref('');
const busy = ref(false);
const apps = ref<Miniapp[]>([]);
const installing = ref(false);
const installInput = ref<HTMLInputElement | null>(null);

async function load(): Promise<void> {
  try {
    const [i, u, a] = await Promise.all([
      apiGet<InviteRow[]>('/admin/invites'),
      apiGet<AdminUser[]>('/admin/users'),
      miniappsApi.list().catch(() => []),
    ]);
    invites.value = i;
    users.value = u;
    apps.value = a;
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
  try {
    const updated = await miniappsApi.setEnabled(app.slug, true);
    apps.value = apps.value.map((a) => (a.uid === updated.uid ? updated : a));
  } catch (err) {
    toast.error(errorMessage(err, '操作失败'));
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
  try {
    await fn();
    await load();
    toast.success(ok);
  } catch (err) {
    toast.error(errorMessage(err, '操作失败'));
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
        <button class="btn btn-ghost" type="button" @click="act(() => apiDelete(`/admin/invites/${i.id}`), '已删除')">删除</button>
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
      <div v-for="a in apps" :key="a.uid" class="invite">
        <div class="min-w-0 flex-1">
          <p class="truncate font-bold">{{ a.name }} <span class="muted sub">v{{ a.version }}</span></p>
          <p class="muted sub">
            {{ a.slug }} · {{ a.capabilities.length }} 项权限
          </p>
        </div>
        <RouterLink :to="`/play/${a.slug}`" class="btn btn-ghost" type="button">试玩</RouterLink>
      </div>
    </section>

    <AdminHelper />

    <section class="card section">
      <h2 class="t">用户</h2>
      <div v-for="u in users" :key="u.uid" class="user">
        <Avatar :name="u.nickname" :seed="u.username" :size="32" />
        <div class="u-body">
          <div class="u-name">{{ u.nickname }} <span class="muted">@{{ u.username }}</span></div>
          <div class="muted sub">{{ u.role === 'admin' ? '管理员' : '成员' }} · {{ u.status === 'active' ? '正常' : '已停用' }}</div>
        </div>
        <template v-if="u.username !== auth.user?.username">
          <button class="btn btn-ghost" type="button" @click="act(() => apiPost(`/admin/users/${u.uid}/status`, { status: u.status === 'active' ? 'disabled' : 'active' }), '已改状态')">
            {{ u.status === 'active' ? '停用' : '启用' }}
          </button>
          <button class="btn btn-ghost" type="button" @click="startReset(u)">重置密码</button>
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
