<script setup lang="ts">
// 写作页（VISUAL-UPGRADE §6 / SCREENS.md §3 · P-C4，与 Android ComposerSheet 一致）：
// ≤640 全屏（顶栏 关闭 / 发布（胶囊为 封存），正文占满，工具栏贴底并随软键盘上移）；桌面居中 600 弹层，内部同一套布局。
// 工具栏：照片、#标签、心情、地点、时空胶囊，右侧「谁能看到」小胶囊。
// 规则不变：未绑定隐藏 couple、胶囊只能 couple/private、纯图可发、草稿自动保存、孤儿附件清理。
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { api, apiGet } from '../api/client.js';
import type { Attachment, Entry, Visibility } from '../api/types.js';
import { useAuthStore } from '../stores/auth.js';
import { useCouple } from '../composables/couple.js';
import { errorMessage, useToast } from '../composables/toast.js';
import MediaImg from './MediaImg.vue';
import VisMenu from './VisMenu.vue';
import { visibilityPolicy } from '../composables/visibility.js';

const props = withDefaults(defineProps<{ autoFocus?: boolean; knownTags?: string[] }>(), { autoFocus: false, knownTags: () => [] });
const emit = defineEmits<{ created: [Entry]; close: [] }>();
const auth = useAuthStore();
const toast = useToast();
const { bound, refresh: refreshCouple } = useCouple();

const uploadIds = new WeakMap<File, string>();
function uploadId(f: File): string {
  let id = uploadIds.get(f);
  if (!id) {
    id = crypto.randomUUID();
    uploadIds.set(f, id);
  }
  return id;
}
const MAX_FILES = 9;
const content = ref('');
const visibility = ref<Visibility>('private');
const files = ref<Attachment[]>([]);
const failedNames = ref<string[]>([]);
const uploading = ref(false);
const submitting = ref(false);
const capsule = ref(false);
const unlockAt = ref('');
const capTitle = ref('');
const mood = ref<string | null>(null);
const place = ref('');
type Panel = 'none' | 'mood' | 'place';
const panel = ref<Panel>('none');
const MOODS = ['😊', '🥰', '😌', '😴', '😢', '😤', '🤒', '🎉'];
function pickVisibility(v: Visibility): void {
  if (v === visibility.value) return;
  if (v === 'public' && !window.confirm('改成「公开」？确认后，这一页就不只是你们俩的了。')) return;
  visibility.value = v;
}
function togglePanel(p: Exclude<Panel, 'none'>): void {
  panel.value = panel.value === p ? 'none' : p;
}
function pickMood(m: string): void {
  mood.value = mood.value === m ? null : m;
  panel.value = 'none';
}
// #标签：光标前正在输入 #xxx 时，从已有标签里补全
const cursor = ref(0);
function autosize(): void {
  const el = ta.value;
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.max(el.scrollHeight, 120)}px`;
}
watch(content, () => void nextTick(autosize));
function focusText(): void {
  ta.value?.focus();
}
function syncCursor(): void {
  cursor.value = ta.value?.selectionStart ?? content.value.length;
}
const TAG_AT_CURSOR = /(^|\s)#([^\s#,，。！？!?;；:：]*)$/;
const tagPrefix = computed<string | null>(() => {
  const m = TAG_AT_CURSOR.exec(content.value.slice(0, cursor.value));
  return m ? (m[2] ?? '') : null;
});
const suggestions = computed(() => {
  const pre = tagPrefix.value;
  if (pre === null) return [];
  const low = pre.toLowerCase();
  return props.knownTags.filter((t) => t.toLowerCase().startsWith(low) && t.toLowerCase() !== low).slice(0, 8);
});
function setCaret(pos: number): void {
  void nextTick(() => {
    const el = ta.value;
    if (!el) return;
    el.focus();
    el.setSelectionRange(pos, pos);
    cursor.value = pos;
  });
}
function pickTag(t: string): void {
  const pre = tagPrefix.value ?? '';
  const start = cursor.value - pre.length - 1;
  content.value = `${content.value.slice(0, start)}#${t} ${content.value.slice(cursor.value)}`;
  setCaret(start + t.length + 2);
}
function insertHash(): void {
  syncCursor();
  const at = cursor.value;
  const before = content.value.slice(0, at);
  const lead = before && !/\s$/.test(before) ? ' ' : '';
  content.value = `${before}${lead}#${content.value.slice(at)}`;
  setCaret(at + lead.length + 1);
}
// 软键盘：工具栏贴着键盘上沿（visualViewport）
const vvStyle = ref<Record<string, string>>({});
function syncViewport(): void {
  const vv = window.visualViewport;
  if (!vv || window.innerWidth > 640) {
    vvStyle.value = {};
    return;
  }
  vvStyle.value = { height: `${Math.round(vv.height)}px`, top: `${Math.round(vv.offsetTop)}px` };
}
// 快捷封存时间（SCREENS §3.2）
const capsuleQuick = [
  { label: '明天', days: 1 },
  { label: '一个月后', days: 30 },
  { label: '一年后', days: 365 },
];
function setUnlock(days: number): void {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(20, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  unlockAt.value = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const restored = ref(false);
const orphanHint = ref(0);
const savedAt = ref(false);
const submitError = ref('');
const fileInput = ref<HTMLInputElement | null>(null);
const ta = ref<HTMLTextAreaElement | null>(null);
const dialog = ref<HTMLElement | null>(null);
/** 打开发布器的那个按钮（关闭后焦点还回去，Esc 不丢焦点） */
let opener: HTMLElement | null = null;
const online = ref(typeof navigator === 'undefined' ? true : navigator.onLine);
const draftKey = computed(() => `union.draft.${auth.user?.uid ?? 'anon'}`);
// 旧版的全局草稿（不分账号）一律丢弃，换账号时不会再读到
try {
  localStorage.removeItem('union.draft');
  localStorage.removeItem('union.draft.anon');
} catch {
  /* 存储不可用时忽略 */
}

// 起笔提示：按日期/时段轮换。提示是建议不是模板，点了才填入并进入编辑。
const PROMPTS: string[][] = [
  ['今天醒来，第一件想到的是……', '此刻窗外的样子，想记下来。', '今天想对 ta 说的一句：'],
  ['今天有一件小事，让我笑了一下：', '如果今天是一张照片，会是——', '此刻的心情，三个词就够：'],
  ['今天晚饭吃了什么？和谁一起？', '记下今天最想留住的一个瞬间。', '有件事想告诉 ta，但还没说出口：'],
];
const builtinPrompts = computed(() => {
  const d = new Date();
  const doy = Math.floor((d.getTime() - new Date(d.getFullYear(), 0, 0).getTime()) / 86400000);
  return PROMPTS[(doy + Math.floor(d.getHours() / 12) + (d.getHours() >= 18 ? 1 : 0)) % PROMPTS.length]!;
});
// 今天的起笔提示由服务端给（GET /prompts/today）；取不到、格式不对、少于 3 条都用内置的
const remotePrompts = ref<string[]>([]);
const prompts = computed(() => (remotePrompts.value.length >= 3 ? remotePrompts.value.slice(0, 3) : builtinPrompts.value));
async function loadPrompts(): Promise<void> {
  try {
    const r = await apiGet<unknown>('/prompts/today');
    const raw = Array.isArray(r) ? r : ((r as { items?: unknown; prompts?: unknown })?.items ?? (r as { prompts?: unknown })?.prompts);
    const list = (Array.isArray(raw) ? raw : [])
      .map((x) => (typeof x === 'string' ? x : (x as { text?: unknown })?.text))
      .filter((x): x is string => typeof x === 'string' && x.trim().length > 0 && x.length <= 60);
    remotePrompts.value = list;
  } catch {
    remotePrompts.value = [];
  }
}
const showPrompts = computed(() => !content.value.trim() && files.value.length === 0);
function usePrompt(p: string): void {
  content.value = p;
  void nextTick(() => {
    const el = ta.value;
    if (el) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
      cursor.value = el.value.length;
    }
  });
}

// 谁能看到的规则统一在 visibilityPolicy（未绑定隐藏 couple；胶囊只能 couple/private）。
const visPolicy = computed(() =>
  visibilityPolicy({
    bound: bound.value,
    capsule: capsule.value,
    requested: visibility.value,
    preference: auth.user?.default_visibility ?? 'couple',
  }),
);
const hiddenVis = computed<Visibility[]>(() => visPolicy.value.hidden);
const lockedVis = computed<Partial<Record<Visibility, string>>>(() => visPolicy.value.locked);
function defaultVis(): Visibility {
  return visibilityPolicy({ bound: bound.value, capsule: capsule.value, preference: auth.user?.default_visibility ?? 'couple' }).effective;
}
function clampVisibility(): void {
  const eff = visPolicy.value.effective;
  if (eff !== visibility.value) visibility.value = eff;
}
watch(visPolicy, clampVisibility);
const unlockError = computed(() => {
  if (!capsule.value || !unlockAt.value) return '';
  const t = new Date(unlockAt.value).getTime();
  return !t || t < Date.now() + 60_000 ? '请选一个未来的时间' : '';
});
const hasBody = computed(() => content.value.trim().length > 0 || files.value.length > 0);
// Web 不做离线队列：离线时按钮置灰 + 提示「离线中，联网后再发」，
// 内容仍随草稿自动存在本地，联网后重新打开发布器即可继续发。
const canSubmit = computed(
  () =>
    online.value &&
    hasBody.value &&
    !submitting.value &&
    !uploading.value &&
    (!capsule.value || (!!unlockAt.value && !unlockError.value)),
);
const disabledReason = computed(() => {
  if (submitting.value) return '';
  if (!online.value) return '离线中，联网后再发';
  if (uploading.value) return '图片上传中，稍等一下';
  if (!hasBody.value) return '写点什么，或选张图';
  if (capsule.value && !unlockAt.value) return '选一个开启时间';
  if (unlockError.value) return unlockError.value;
  return '';
});
const submitLabel = computed(() => {
  if (submitting.value) return capsule.value ? '封存中' : '发布中';
  if (submitError.value) return '重试';
  return capsule.value ? '封存' : '发布';
});

// ---- 草稿：1 秒防抖写本地 ----
let timer: ReturnType<typeof setTimeout> | null = null;
/** 发布成功后置 true：卸载与 close 都不再写回草稿，避免下次打开「恢复」刚发出去的内容 */
let published = false;
function writeDraft(): void {
  if (published || !auth.user?.uid) return;
  try {
    if (!content.value && !files.value.length && !capsule.value && !mood.value && !place.value) {
      localStorage.removeItem(draftKey.value);
      savedAt.value = false;
      return;
    }
    localStorage.setItem(
      draftKey.value,
      JSON.stringify({ content: content.value, visibility: visibility.value, capsule: capsule.value, unlockAt: unlockAt.value, capTitle: capTitle.value, mood: mood.value, place: place.value, files: files.value }),
    );
    savedAt.value = true;
  } catch {
    /* 存储不可用时静默 */
  }
}
function scheduleDraft(): void {
  if (published) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(writeDraft, 1000);
}
watch([content, visibility, capsule, unlockAt, capTitle, mood, place, files], scheduleDraft, { deep: true });
function restoreDraft(): void {
  if (!auth.user?.uid) return;
  try {
    const raw = localStorage.getItem(draftKey.value);
    if (!raw) return;
    const d = JSON.parse(raw) as { content?: string; visibility?: Visibility; capsule?: boolean; unlockAt?: string; capTitle?: string; mood?: string | null; place?: string; files?: Attachment[] };
    if (!d.content && !d.files?.length) return;
    content.value = d.content ?? '';
    capsule.value = !!d.capsule;
    unlockAt.value = d.unlockAt ?? '';
    capTitle.value = d.capTitle ?? '';
    mood.value = d.mood ?? null;
    place.value = d.place ?? '';
    files.value = Array.isArray(d.files) ? d.files : [];
    if (d.visibility) visibility.value = d.visibility;
    restored.value = true;
    orphanHint.value = files.value.length;
    clampVisibility();
  } catch {
    /* 草稿损坏：忽略 */
  }
}
async function discardDraft(): Promise<void> {
  const old = files.value;
  content.value = '';
  files.value = [];
  capsule.value = false;
  unlockAt.value = '';
  capTitle.value = '';
  mood.value = null;
  place.value = '';
  restored.value = false;
  orphanHint.value = 0;
  visibility.value = defaultVis();
  try {
    localStorage.removeItem(draftKey.value);
  } catch {
    /* ignore */
  }
  savedAt.value = false;
  await Promise.all(old.map((f) => api(`/attachments/${f.uid}`, { method: 'DELETE' }).catch(() => undefined)));
}

// ---- 图片 ----
async function upload(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const list = input.files ? [...input.files] : [];
  input.value = '';
  if (!list.length) return;
  const room = MAX_FILES - files.value.length;
  if (room <= 0) {
    toast.info(`最多 ${MAX_FILES} 张`);
    return;
  }
  if (list.length > room) toast.info(`最多 ${MAX_FILES} 张，已选前 ${room} 张`);
  uploading.value = true;
  failedNames.value = [];
  for (const f of list.slice(0, room)) {
    try {
      const form = new FormData();
      form.append('file', f);
      // 同一文件重试复用 client_id：服务端幂等返回同一附件，不产生孤儿。
      files.value.push(await api<Attachment>(`/attachments?client_id=${uploadId(f)}`, { method: 'POST', form }));
    } catch {
      failedNames.value.push(f.name);
    }
  }
  uploading.value = false;
  if (failedNames.value.length) toast.error(`${failedNames.value.length} 张没传上去，可以重新选`);
}
async function removeFile(a: Attachment): Promise<void> {
  files.value = files.value.filter((x) => x.uid !== a.uid);
  // 已上传但不再使用的附件不留成孤儿
  await api(`/attachments/${a.uid}`, { method: 'DELETE' }).catch(() => undefined);
}

// ---- 关闭（保存草稿） ----
function close(): void {
  if (timer) clearTimeout(timer);
  writeDraft();
  if (hasBody.value) toast.info('草稿已保存');
  emit('close');
}

// ---- 发布 ----
function successToast(v: Visibility): string {
  if (v === 'couple') return '已发布 · 只有我们俩';
  if (v === 'public') return '已发布 · 站里的朋友都能看到';
  return '已发布 · 只有自己';
}
async function submit(): Promise<void> {
  if (!canSubmit.value) return;
  submitting.value = true;
  submitError.value = '';
  try {
    const body: Record<string, unknown> = {
      kind: capsule.value ? 'capsule' : 'memo',
      content: content.value.trim(),
      visibility: visibility.value,
    };
    if (mood.value) body.mood = mood.value;
    if (place.value.trim()) body.location = { name: place.value.trim() };
    if (files.value.length) body.attachment_uids = files.value.map((f) => f.uid);
    if (capsule.value) {
      body.locked_until = Math.floor(new Date(unlockAt.value).getTime() / 1000);
      if (capTitle.value.trim()) body.title = capTitle.value.trim();
    }
    const v = visibility.value;
    const entry = await api<Entry>('/entries', { method: 'POST', body });
    if (timer) clearTimeout(timer);
    published = true;
    content.value = '';
    files.value = [];
    capsule.value = false;
    capTitle.value = '';
    unlockAt.value = '';
    mood.value = null;
    place.value = '';
    try {
      localStorage.removeItem(draftKey.value);
    } catch {
      /* ignore */
    }
    savedAt.value = false;
    toast.success(successToast(v));
    emit('created', entry);
    emit('close');
  } catch (err) {
    // 留在发布器，保留全部内容
    submitError.value = errorMessage(err, '没能发出去');
  } finally {
    submitting.value = false;
  }
}
function onKey(e: KeyboardEvent): void {
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') void submit();
  if (e.key === 'Escape') {
    e.stopPropagation();
    close();
    return;
  }
  // 焦点陷阱：Tab 只在弹层内循环，不跳到背景导航
  if (e.key === 'Tab') {
    const root = dialog.value;
    if (!root) return;
    const items = Array.from(
      root.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),textarea,input:not([disabled]),select,[tabindex]:not([tabindex="-1"])'),
    ).filter((el) => el.offsetParent !== null || el === document.activeElement);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last?.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first?.focus();
    }
  }
}
function onNet(): void {
  online.value = navigator.onLine;
}
onMounted(async () => {
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  window.addEventListener('online', onNet);
  window.addEventListener('offline', onNet);
  syncViewport();
  window.visualViewport?.addEventListener('resize', syncViewport);
  window.visualViewport?.addEventListener('scroll', syncViewport);
  window.addEventListener('resize', syncViewport);
  visibility.value = defaultVis();
  restoreDraft();
  void loadPrompts();
  await refreshCouple();
  if (!restored.value) visibility.value = defaultVis();
  clampVisibility();
  void nextTick(autosize);
  if (props.autoFocus) void nextTick(() => ta.value?.focus());
});
onBeforeUnmount(() => {
  window.removeEventListener('online', onNet);
  window.removeEventListener('offline', onNet);
  window.visualViewport?.removeEventListener('resize', syncViewport);
  window.visualViewport?.removeEventListener('scroll', syncViewport);
  window.removeEventListener('resize', syncViewport);
  if (timer) clearTimeout(timer);
  writeDraft();
  // 焦点回到触发「写一页」的那个元素（侧栏按钮 / 底部 +），避免 Esc 后焦点丢在 body
  const back = opener;
  opener = null;
  if (back && document.contains(back)) void nextTick(() => back.focus());
});
</script>

<template>
  <Teleport to="body">
    <div class="cp-scrim" @click.self="close">
      <div ref="dialog" class="cp-dialog" :style="vvStyle" role="dialog" aria-modal="true" aria-label="写一页" @keydown="onKey">
        <header class="cp-head">
          <button type="button" class="cp-close" aria-label="关闭，内容会存成草稿" @click="close">关闭</button>
          <button
            type="button"
            class="btn btn-primary send"
            :disabled="!canSubmit"
            :aria-disabled="!canSubmit"
            :title="disabledReason"
            @click="submit"
          >
            {{ submitLabel }}
          </button>
        </header>

        <p v-if="restored" class="status">
          已恢复草稿<template v-if="orphanHint"> · 含 {{ orphanHint }} 张已上传、还没记下的图片</template>
          <button type="button" class="link" @click="discardDraft">丢弃</button>
        </p>

        <div class="cp-body" @click.self="focusText">
          <textarea
            ref="ta"
            v-model="content"
            class="cp-text serif"
            aria-label="写一页"
            placeholder="今天想记点什么？"
            @input="syncCursor"
            @click="syncCursor"
            @keyup="syncCursor"
            @select="syncCursor"
          ></textarea>

          <div v-if="files.length || uploading" class="previews">
            <span v-for="f in files" :key="f.uid" class="preview">
              <MediaImg :uid="f.uid" :alt="f.filename" />
              <button type="button" class="x" :aria-label="`移除 ${f.filename}`" @click="removeFile(f)">×</button>
            </span>
            <span v-if="uploading" class="preview up" role="status">上传中</span>
          </div>
          <p v-if="failedNames.length" class="err" role="alert">没传上去：{{ failedNames.join('、') }}。换一张或稍后再选。</p>

          <div v-if="showPrompts" class="prompts">
            <button v-for="(p, i) in prompts" :key="p" type="button" class="prompt" :style="{ '--i': i }" @click="usePrompt(p)">
              <span class="prompt-ic" aria-hidden="true">✎</span>
              <span>{{ p }}</span>
            </button>
          </div>

          <div v-if="capsule" class="capsule">
            <div class="cap-row">
              <label class="label" for="unlock" style="margin: 0">封存到</label>
              <input id="unlock" v-model="unlockAt" class="field" type="datetime-local" />
            </div>
            <div class="cap-quick" role="group" aria-label="快捷时间">
              <button v-for="q in capsuleQuick" :key="q.label" type="button" class="cap-chip" @click="setUnlock(q.days)">{{ q.label }}</button>
            </div>
            <div class="cap-row">
              <label class="label" for="cap-title" style="margin: 0">封皮标题</label>
              <input id="cap-title" v-model="capTitle" class="field" type="text" maxlength="30" placeholder="可以不写，例如「给三个月后的我们」" />
            </div>
            <p v-if="unlockError" class="err" role="alert">{{ unlockError }}</p>
            <p class="hint">封存后，ta 只会看到信封，到时间才能打开。{{ bound ? '' : '还没绑定 ta，这封信只有你自己能收到。' }}</p>
          </div>
        </div>

        <div class="cp-bottom">
          <p v-if="submitError" class="err" role="alert">没能发出去：{{ submitError }}。内容还在，可以重试。</p>
          <p v-if="!online" class="hint net-hint" role="status">离线中，联网后再发</p>
          <p v-else-if="disabledReason && hasBody" class="hint">{{ disabledReason }}</p>
          <p v-if="!bound" class="hint">
            还没绑定 ta，这一页默认只有你能看到。
            <router-link class="link" to="/connections?guide=1" @click="close">去绑定</router-link>
          </p>
          <p v-if="savedAt && !restored" class="hint saved" aria-live="polite">草稿已保存</p>

          <div v-if="suggestions.length" class="chips" role="group" aria-label="已有标签">
            <button v-for="t in suggestions" :key="t" type="button" class="chip" @click="pickTag(t)">#{{ t }}</button>
          </div>

          <div v-if="mood || place" class="chips picked">
            <button v-if="mood" type="button" class="chip on" :aria-label="`心情 ${mood}，点一下取消`" @click="mood = null">{{ mood }} ×</button>
            <button v-if="place" type="button" class="chip on" :aria-label="`地点 ${place}，点一下取消`" @click="place = ''">📍 {{ place }} ×</button>
          </div>

          <div v-if="panel === 'mood'" class="moods" role="group" aria-label="选一个心情">
            <button v-for="m in MOODS" :key="m" type="button" class="mood" :class="{ on: mood === m }" :aria-pressed="mood === m" @click="pickMood(m)">{{ m }}</button>
          </div>
          <div v-if="panel === 'place'" class="place-row">
            <input v-model="place" class="field" type="text" maxlength="60" placeholder="在哪儿？手填就好，不会取定位" aria-label="地点" @keydown.enter.prevent="panel = 'none'" />
            <button type="button" class="btn btn-ghost" @click="panel = 'none'">好了</button>
          </div>
        </div>

        <footer class="cp-foot">
          <div class="tools">
            <button type="button" class="tool" :disabled="uploading || files.length >= MAX_FILES" aria-label="添加照片" @click="fileInput?.click()">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3" /><circle cx="8.5" cy="10" r="1.5" /><path d="M21 16l-5-5-7 7" /></svg>
              <span>{{ uploading ? '上传中' : '照片' }}</span>
            </button>
            <button type="button" class="tool" aria-label="插入标签" @click="insertHash">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 9h14M5 15h14M10 4L8 20M16 4l-2 16" /></svg>
              <span>标签</span>
            </button>
            <button type="button" class="tool" :class="{ on: !!mood || panel === 'mood' }" :aria-pressed="panel === 'mood'" aria-label="心情" @click="togglePanel('mood')">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M8.5 14.2c1 1.4 2.2 2 3.5 2s2.5-.6 3.5-2" /><path d="M9 10h.01M15 10h.01" /></svg>
              <span>心情</span>
            </button>
            <button type="button" class="tool" :class="{ on: !!place || panel === 'place' }" :aria-pressed="panel === 'place'" aria-label="地点" @click="togglePanel('place')">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s7-6.2 7-11a7 7 0 10-14 0c0 4.8 7 11 7 11z" /><circle cx="12" cy="10" r="2.5" /></svg>
              <span>地点</span>
            </button>
            <button type="button" class="tool" :class="{ gold: capsule }" :aria-pressed="capsule" aria-label="时空胶囊" @click="capsule = !capsule">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9s8 4 8 9" /></svg>
              <span>胶囊</span>
            </button>
            <input ref="fileInput" type="file" accept="image/*" multiple hidden @change="upload" />
          </div>
          <VisMenu :model-value="visibility" :hidden="hiddenVis" :locked="lockedVis" align="up" compact @update:model-value="pickVisibility" />
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.cp-scrim {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--sp-24);
  background: var(--scrim);
  -webkit-backdrop-filter: blur(6px);
  backdrop-filter: blur(6px);
  animation: scrimIn 220ms ease both;
}
@keyframes scrimIn {
  from {
    opacity: 0;
  }
}
.cp-dialog {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 600px;
  max-width: 100%;
  height: min(640px, calc(100vh - 48px));
  box-sizing: border-box;
  overflow: hidden;
  background: var(--color-card);
  border-radius: var(--r-sheet);
  box-shadow: var(--sh-pop);
  animation: dialogIn 300ms var(--e-out) both;
}
@keyframes dialogIn {
  from {
    opacity: 0;
    transform: translateY(16px) scale(0.98);
  }
}
.cp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--sp-10) var(--sp-14) var(--sp-6) var(--sp-8);
  flex: none;
}
.cp-close {
  min-height: 44px;
  min-width: 56px;
  padding: 0 var(--sp-14);
  border: 0;
  border-radius: 999px;
  background: none;
  color: var(--color-ink-2);
  font: inherit;
  font-size: var(--fs-body);
  cursor: pointer;
}
.cp-close:hover {
  background: color-mix(in srgb, var(--color-ink) 6%, transparent);
  color: var(--color-ink);
}
.send {
  flex: none;
  min-width: 76px;
}
.cp-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: var(--sp-2) var(--sp-22) var(--sp-8);
  display: flex;
  flex-direction: column;
  gap: var(--sp-12);
}
.cp-text {
  display: block;
  width: 100%;
  box-sizing: border-box;
  flex: none;
  min-height: 120px;
  overflow: hidden;
  border: 0;
  border-radius: var(--r-in);
  resize: none;
  background: transparent;
  color: var(--color-ink);
  font-size: var(--fs-title-3);
  line-height: 1.6;
  padding: var(--sp-4) 0;
  font-family: var(--font-serif);
  outline: none;
}
.cp-text:focus-visible {
  outline: 2px solid var(--color-a-ink);
  outline-offset: 4px;
}
.cp-text::placeholder {
  color: var(--color-ink-2);
}
.prompts {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-8);
}
.prompt {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-8);
  min-height: 44px;
  padding: var(--sp-6) var(--sp-14);
  border-radius: 999px;
  border: 1px solid var(--color-line);
  background: color-mix(in srgb, var(--color-paper) 60%, transparent);
  color: var(--color-ink);
  font-size: var(--fs-body-s);
  font-family: var(--font-serif);
  text-align: left;
  cursor: pointer;
  animation: rise 420ms var(--e-out) both;
  animation-delay: calc(var(--i, 0) * 60ms);
  transition: border-color 160ms var(--e-out), background-color 160ms var(--e-out);
}
.prompt:hover {
  border-color: var(--color-a);
  background: var(--color-a-soft);
}
.prompt-ic {
  color: var(--color-a-ink);
  flex: none;
}
.previews {
  display: flex;
  gap: var(--sp-8);
  flex-wrap: wrap;
  flex: none;
}
.preview {
  position: relative;
  width: 72px;
  height: 72px;
  border-radius: var(--r-in);
  box-shadow: var(--sh-1);
}
.preview :deep(img) {
  border-radius: var(--r-in);
}
.preview .x::after {
  content: '';
  position: absolute;
  inset: -8px;
}
.preview .x {
  position: absolute;
  top: 2px;
  right: 2px;
  width: 28px;
  height: 28px;
  border-radius: 999px;
  border: 0;
  background: rgba(0, 0, 0, 0.6);
  color: #fff;
  font-size: var(--fs-body);
  line-height: 1;
  cursor: pointer;
  z-index: 2;
}
.preview.up {
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: var(--fs-13);
  background: var(--color-sunken);
  color: var(--color-ink-2);
}
.cap-quick {
  display: flex;
  gap: var(--sp-6);
  flex-wrap: wrap;
}
.cap-chip {
  min-height: 44px;
  padding: 0 var(--sp-14);
  border: 1px solid var(--color-line);
  border-radius: 999px;
  background: var(--color-card);
  color: var(--color-ink);
  font-size: var(--fs-13);
  font-family: inherit;
  cursor: pointer;
}
.cap-chip:hover {
  border-color: var(--color-gold);
  color: var(--color-gold-ink);
}
.capsule {
  display: flex;
  flex-direction: column;
  gap: var(--sp-6);
  padding: var(--sp-12);
  border-radius: var(--r-in);
  background: var(--color-gold-soft);
  flex: none;
}
.cap-row {
  display: flex;
  align-items: center;
  gap: var(--sp-8);
}
.status,
.hint {
  margin: 0;
  font-size: var(--fs-13);
  color: var(--color-ink-2);
}
.status {
  padding: 0 var(--sp-22);
}
.err {
  margin: 0;
  font-size: var(--fs-13);
  color: var(--color-danger);
}
.link {
  color: var(--color-a-ink);
  text-decoration: underline;
  text-underline-offset: 3px;
  background: none;
  border: 0;
  padding: 0 var(--sp-4);
  min-height: 44px;
  font: inherit;
  cursor: pointer;
}
.cp-bottom {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: var(--sp-4);
  padding: 0 var(--sp-22) var(--sp-6);
}
.chips {
  display: flex;
  gap: var(--sp-8);
  overflow-x: auto;
  padding: var(--sp-2) 0;
}
.chip {
  flex: none;
  min-height: 44px;
  padding: 0 var(--sp-14);
  border: 1px solid var(--color-line);
  border-radius: 999px;
  background: var(--color-card);
  color: var(--color-ink);
  font: inherit;
  font-size: var(--fs-body-s);
  cursor: pointer;
}
.chip.on {
  background: var(--color-sunken);
}
.moods {
  display: flex;
  gap: var(--sp-2);
  overflow-x: auto;
}
.mood {
  flex: none;
  width: 48px;
  height: 48px;
  border: 0;
  border-radius: 999px;
  background: none;
  font-size: var(--fs-title-1);
  cursor: pointer;
}
.mood.on {
  background: var(--color-sunken);
}
.place-row {
  display: flex;
  align-items: center;
  gap: var(--sp-8);
}
.place-row .field {
  flex: 1;
  min-width: 0;
}
.cp-foot {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--sp-8);
  padding: var(--sp-8) var(--sp-14) var(--sp-10) var(--sp-12);
  border-top: 1px solid var(--color-line);
}
.tools {
  display: flex;
  align-items: center;
  gap: 0;
  flex: 1;
  min-width: 0;
}
.tool {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--sp-6);
  min-width: 44px;
  min-height: 44px;
  padding: 0 var(--sp-8);
  border: 0;
  border-radius: var(--r-pill);
  background: none;
  color: var(--color-ink-2);
  font-size: var(--fs-13);
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
}
.tool span {
  display: none;
}
.tool:hover:not(:disabled) {
  background: color-mix(in srgb, var(--color-ink) 6%, transparent);
  color: var(--color-ink);
}
.tool:disabled {
  color: var(--color-ink-2);
  opacity: 0.8;
  cursor: not-allowed;
}
.tool.on {
  color: var(--color-a-ink);
}
.tool.gold {
  color: var(--color-gold-ink);
  background: var(--color-gold-soft);
  font-weight: 600;
}
/* 写作页右侧的「谁能看到」：任何宽度都是 图标 + 文字 的小胶囊 */
.cp-foot :deep(.vm.compact .vm-txt) {
  display: inline;
}
@media (min-width: 641px) {
  .tool span {
    display: inline;
  }
  .tool {
    padding: 0 var(--sp-10);
  }
}
@media (max-width: 640px) {
  .cp-scrim {
    padding: 0;
    align-items: stretch;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }
  .cp-dialog {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    width: 100%;
    height: 100dvh;
    max-width: none;
    border-radius: 0;
    box-shadow: none;
    background: var(--color-paper);
    animation: pageUp 260ms var(--e-out) both;
  }
  @keyframes pageUp {
    from {
      transform: translateY(24px);
      opacity: 0.4;
    }
  }
  .cp-head {
    padding-top: calc(var(--sp-8) + env(safe-area-inset-top));
  }
  .cp-body {
    padding: var(--sp-2) var(--sp-18) var(--sp-8);
  }
  .status,
  .cp-bottom {
    padding-left: var(--sp-18);
    padding-right: var(--sp-18);
  }
  .cp-foot {
    padding: var(--sp-6) var(--sp-12) calc(var(--sp-8) + env(safe-area-inset-bottom)) var(--sp-6);
    background: var(--color-card);
  }
}
@media (prefers-reduced-motion: reduce) {
  .cp-scrim,
  .cp-dialog,
  .prompt {
    animation: none;
  }
}
</style>
