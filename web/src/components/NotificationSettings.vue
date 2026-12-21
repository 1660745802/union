<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { apiGet, apiPatch, apiPost } from '../api/client.js';
import { errorMessage, useToast } from '../composables/toast.js';

interface Notif {
  available: boolean;
  ntfy_url: string | null;
  topic: string | null;
  partner: boolean;
  event: boolean;
  capsule: boolean;
}
type Key = 'partner' | 'event' | 'capsule';
const toast = useToast();
const n = ref<Notif | null>(null);
const failed = ref(false);
const busy = ref(false);
const rows: { key: Key; title: string; desc: string }[] = [
  { key: 'partner', title: 'ta 发来新内容', desc: 'ta 发布「情侣可见」的内容，或增改共享安排时提醒你。不会提醒 ta 的私有内容，也不会提醒你自己写的。' },
  { key: 'event', title: '纪念日临近', desc: '按每个纪念日里设置的 7 天前、1 天前和当天提醒。只提醒一次，不会反复打扰。' },
  { key: 'capsule', title: '胶囊到期', desc: '时空胶囊到了开启时间，提醒你去看。信封里写了什么，通知里不会显示。' },
];
async function load(): Promise<void> {
  failed.value = false;
  try {
    n.value = await apiGet<Notif>('/me/notifications');
  } catch {
    failed.value = true;
  }
}
async function toggle(k: Key): Promise<void> {
  if (!n.value || busy.value) return;
  const next = !n.value[k];
  n.value = { ...n.value, [k]: next }; // 先给反馈，失败再回滚
  busy.value = true;
  try {
    n.value = await apiPatch<Notif>('/me/notifications', { [k]: next });
  } catch (err) {
    n.value = { ...n.value, [k]: !next };
    toast.error(errorMessage(err, '没保存上，稍后再试'));
  } finally {
    busy.value = false;
  }
}
async function rotate(): Promise<void> {
  try {
    n.value = await apiPost<Notif>('/me/notifications/rotate', {});
    confirmRotate.value = false;
    toast.success('已换新主题，请重新订阅');
  } catch (err) {
    toast.error(errorMessage(err, '没换成功'));
  }
}
async function test(): Promise<void> {
  try {
    await apiPost('/me/notifications/test', {});
    toast.success('已发出一条测试通知');
  } catch (err) {
    toast.error(errorMessage(err, '没发出去，检查一下推送设置'));
  }
}
const subscribeUrl = (): string => (n.value?.ntfy_url && n.value.topic ? `${n.value.ntfy_url.replace(/\/$/, '')}/${n.value.topic}` : '');
const maskedAddr = computed(() => {
  const u = subscribeUrl();
  if (!u) return '';
  const i = u.lastIndexOf('/');
  const host = u.slice(0, i + 1);
  const t = u.slice(i + 1);
  if (t.length <= 8) return host + '••••••';
  return `${host}${t.slice(0, 8)}…${t.slice(-3)}`;
});
const confirmRotate = ref(false);
function askRotate(): void {
  confirmRotate.value = true;
}
async function copyAddr(): Promise<void> {
  const url = subscribeUrl();
  if (!url) return;
  try {
    if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
    await navigator.clipboard.writeText(url);
    toast.success('已复制，去 ntfy 里粘贴订阅');
  } catch {
    toast.error('复制不了，请长按地址手动复制');
  }
}
onMounted(load);
</script>

<template>
  <section class="card section" aria-labelledby="notif-t">
    <h2 id="notif-t" class="t">通知</h2>
    <p v-if="failed" class="muted sub">通知设置没加载出来。<button class="link" type="button" @click="load">重试</button></p>
    <p v-else-if="n && !n.available" class="muted sub">
      推送还没开通，开关先保存，开通后自动生效。
    </p>
    <template v-if="n">
      <div v-for="r in rows" :key="r.key" class="nrow">
        <div class="grow">
          <div class="nt" :id="`n-${r.key}`">{{ r.title }}</div>
          <div class="muted sub">{{ r.desc }}</div>
        </div>
        <button
          type="button"
          role="switch"
          class="sw"
          :aria-checked="n[r.key]"
          :aria-labelledby="`n-${r.key}`"
          @click="toggle(r.key)"
        />
      </div>
      <div class="sub-box">
        <template v-if="maskedAddr">
          <div class="sub">在 ntfy App 里订阅下面这个地址：</div>
          <code class="addr">{{ maskedAddr }}</code>
          <div class="muted sub">这个主题名就是你的通知口令，别发给别人。</div>
        </template>
        <div class="row">
          <button class="btn" type="button" :disabled="!n.available || busy" @click="test">发一条测试</button>
          <button class="btn btn-ghost" type="button" :disabled="!n.available || busy" @click="askRotate">换新主题</button>
          <button class="btn btn-ghost" type="button" :disabled="busy" @click="copyAddr">复制地址</button>
        </div>
        <p v-if="!n.available" class="muted sub">推送还没开通，「发一条测试」和「换新主题」暂时用不了。</p>
        <p class="muted sub">想在夜里安静一点，可以在 ntfy App 里设免打扰。</p>
        <p class="muted sub">不会有营销推送，也不会提醒你「多久没理 ta」。</p>
        <div v-if="confirmRotate" class="row confirm-box" role="alertdialog" aria-label="确认换新主题">
          <p class="muted sub">换新口令后，手机上旧的订阅会收不到通知，需要重新订阅。继续？</p>
          <div class="row">
            <button class="btn" type="button" :disabled="busy" @click="rotate">换新</button>
            <button class="btn btn-ghost" type="button" :disabled="busy" @click="confirmRotate = false">取消</button>
          </div>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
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
.sub {
  font-size: var(--fs-caption);
  margin: var(--sp-2) 0 0;
}
.nrow {
  display: flex;
  align-items: center;
  gap: var(--sp-12);
  min-height: 56px;
}
.confirm-box {
  flex-direction: column;
  align-items: stretch;
  gap: var(--sp-8);
  padding: var(--sp-10) var(--sp-12);
  border-radius: var(--r-in, 12px);
  background: var(--color-sunken, rgba(0, 0, 0, 0.04));
}
.grow {
  flex: 1;
  min-width: 0;
}
.nt {
  font-size: var(--fs-15);
  font-weight: 600;
}
.sw {
  position: relative;
  flex: none;
  width: 52px;
  height: 44px;
  background: none;
  border: 0;
  cursor: pointer;
}
.sw::before {
  content: '';
  position: absolute;
  left: 0;
  top: 6px;
  width: 52px;
  height: 32px;
  border-radius: 999px;
  background: var(--color-sunken, rgba(0, 0, 0, 0.08));
  border: 1px solid var(--color-line-ctl, #8c8375);
  box-sizing: border-box;
}
.sw::after {
  content: '';
  position: absolute;
  left: 4px;
  top: 10px;
  width: 24px;
  height: 24px;
  border-radius: 999px;
  background: var(--color-ink-2);
  transition: transform 0.15s;
}
.sw[aria-checked='true']::before {
  background: var(--color-a-ink);
  border-color: var(--color-a-ink);
}
.sw[aria-checked='true']::after {
  transform: translateX(20px);
  background: var(--color-on-primary, #fff);
}
@media (prefers-reduced-motion: reduce) {
  .sw::after {
    transition: none;
  }
}
.sub-box {
  display: flex;
  flex-direction: column;
  gap: var(--sp-6);
  padding-top: var(--sp-8);
  border-top: 1px solid var(--color-line);
}
.addr {
  font-size: var(--fs-caption);
  word-break: break-all;
  user-select: all;
}
.row {
  display: flex;
  gap: var(--sp-8);
  flex-wrap: wrap;
}
</style>
