<script setup lang="ts">
// 「邀请朋友」：自己生成邀请、复制发给朋友。只显示邀请本身与状态，不显示谁用了。
import { computed, onMounted, ref } from 'vue';
import { apiDelete, apiGet, apiPost } from '../api/client.js';
import { errorMessage, useToast } from '../composables/toast.js';
import { formatDayKeyWd } from '../composables/time.js';

interface MyInvite {
  id: number;
  code: string;
  expires_at: number | null;
  created_at: number;
  status: 'open' | 'used' | 'expired';
  used_at: number | null;
}
interface Mine {
  items: MyInvite[];
  limit: number;
  open_count: number;
}

const toast = useToast();
const data = ref<Mine | null>(null);
const loadErr = ref('');
const busy = ref(false);
const days = ref(7);
const DAYS = [
  { v: 1, label: '1 天' },
  { v: 7, label: '7 天' },
  { v: 30, label: '30 天' },
];

const full = computed(() => !!data.value && data.value.open_count >= data.value.limit);
const shown = computed(() => (data.value?.items ?? []).slice(0, 10));

function dayText(sec: number): string {
  const d = new Date(sec * 1000);
  const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return formatDayKeyWd(key);
}
function statusText(i: MyInvite): string {
  if (i.status === 'used') return '已经有人用了';
  if (i.status === 'expired') return '过期了';
  return i.expires_at ? `${dayText(i.expires_at)} 前有效` : '一直有效';
}

async function load(): Promise<void> {
  try {
    data.value = await apiGet<Mine>('/invites');
    loadErr.value = '';
  } catch {
    loadErr.value = '没读出来，稍后再试';
  }
}
async function create(): Promise<void> {
  if (busy.value || full.value) return;
  busy.value = true;
  try {
    const inv = await apiPost<MyInvite>('/invites', { days: days.value });
    await load();
    await copy(inv.code, '新的邀请已生成，');
  } catch (e) {
    toast.error(errorMessage(e));
  } finally {
    busy.value = false;
  }
}
async function copy(code: string, prefix = ''): Promise<void> {
  try {
    if (!navigator.clipboard?.writeText) throw new Error('no clipboard');
    await navigator.clipboard.writeText(code);
    toast.success(`${prefix}已复制，发给朋友吧`);
  } catch {
    toast.info(`${prefix}长按邀请码复制就好`);
  }
}
async function remove(i: MyInvite): Promise<void> {
  try {
    await apiDelete(`/invites/${i.id}`);
    toast.success('已删除');
    await load();
  } catch (e) {
    toast.error(errorMessage(e));
  }
}
onMounted(load);
</script>

<template>
  <section class="card section" aria-labelledby="inv-h">
    <h2 id="inv-h" class="t">邀请朋友</h2>
    <p class="muted sub">想让谁一起来，生成一个邀请，把邀请码发给 ta。每个邀请只能用一次。</p>
    <p v-if="loadErr" class="muted sub" role="alert">{{ loadErr }} <button class="link" type="button" @click="load">重试</button></p>
    <template v-else-if="data">
      <div class="seg" role="radiogroup" aria-label="邀请多久有效">
        <button
          v-for="d in DAYS"
          :key="d.v"
          type="button"
          role="radio"
          :aria-checked="days === d.v"
          class="seg-item"
          :class="{ on: days === d.v }"
          @click="days = d.v"
        >{{ d.label }}</button>
      </div>
      <button class="btn" type="button" :disabled="busy || full" @click="create">
        {{ busy ? '生成中…' : '生成邀请' }}
      </button>
      <p v-if="full" class="muted sub">手里已经有 {{ data.limit }} 个还没用的了，先用掉或删掉一个吧。</p>
      <ul v-if="shown.length" class="list">
        <li v-for="i in shown" :key="i.id" class="inv" :class="{ dim: i.status !== 'open' }">
          <div class="inv-main">
            <code class="code">{{ i.code }}</code>
            <span class="muted sub">{{ statusText(i) }}</span>
          </div>
          <template v-if="i.status === 'open'">
            <button class="btn btn-ghost" type="button" :aria-label="`复制邀请码 ${i.code}`" @click="copy(i.code)">复制</button>
            <button class="btn btn-ghost" type="button" :aria-label="`删除邀请码 ${i.code}`" @click="remove(i)">删除</button>
          </template>
        </li>
      </ul>
      <p v-else class="muted sub">还没有邀请。</p>
    </template>
  </section>
</template>

<style scoped>
.section { display: flex; flex-direction: column; gap: var(--sp-10); }
.seg { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--sp-8); }
.seg-item {
  min-height: 44px; border-radius: 999px; border: 1px solid var(--color-line-ctl);
  background: var(--color-card); color: var(--color-ink); font: inherit; cursor: pointer;
}
.seg-item.on { border-color: var(--color-a-ink); color: var(--color-a-ink); font-weight: 600; }
.list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.inv { display: flex; align-items: center; gap: var(--sp-6); padding: var(--sp-8) 0; border-top: 1px solid var(--color-line); }
.inv.dim .code { text-decoration: line-through; color: var(--color-ink-2); }
.inv-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--sp-2); }
.code { font-family: var(--font-mono, ui-monospace, monospace); font-size: var(--fs-title-3); letter-spacing: 0.08em; user-select: all; }
.link { background: none; border: 0; padding: 0 var(--sp-4); min-height: 44px; color: var(--color-a-ink); font: inherit; text-decoration: underline; cursor: pointer; }
</style>
