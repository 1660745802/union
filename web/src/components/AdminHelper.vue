<script setup lang="ts">
// 管理员页「小助手」：连接设置 + 小助手生成的内容（可停用）。接口见 docs/API.md §10.1
import { onMounted, ref } from 'vue';
import { apiGet, apiPost, apiPut } from '../api/client.js';
import { errorMessage, useToast } from '../composables/toast.js';

interface Settings {
  enabled: boolean;
  switch_on: boolean;
  base_url: string;
  model: string;
  daily_limit: number;
  api_key_set: boolean;
  api_key_masked: string;
  api_key_unreadable: boolean;
  helper_posts: boolean;
  helper_comments: boolean;
  used_today: number;
  unused_questions: number;
}
interface QuestionRow {
  uid: string;
  text: string;
  disabled: boolean;
  used_days: number;
  created_at: number;
}

interface CopyRow { id: number; text: string; disabled: boolean }
interface FlagRow {
  id: number; entry_uid: string; category: 'ad' | 'abuse'; reason: string; status: string;
  author: { uid: string; nickname: string } | null; excerpt: string | null;
}
interface WeekRow {
  week_start: string; suggestions: string[];
  stats: {
    week_start: string; week_end: string; active_couples: number; total_couples: number; new_posts: number;
    new_public_posts: number; qa_completion_rate: number | null; new_users: number; errors_5xx: number;
  };
}
const COPY_KINDS: Array<{ key: string; label: string }> = [
  { key: 'notify_page', label: 'ta 写了新一页' },
  { key: 'notify_plan', label: '安排有变动' },
  { key: 'notify_remind', label: '纪念日与胶囊' },
  { key: 'prompt', label: '写作起笔提示' },
];

const toast = useToast();
const copyKind = ref('notify_page');
const copyItems = ref<CopyRow[]>([]);
const copyLoading = ref(false);
const copyGenerating = ref(false);
const flags = ref<FlagRow[]>([]);
const weekly = ref<WeekRow[]>([]);
const s = ref<Settings | null>(null);
const baseUrl = ref('');
const model = ref('');
const limit = ref(50);
const apiKey = ref('');
const switchOn = ref(false);
const helperPosts = ref(true);
const helperComments = ref(true);
const saving = ref(false);
const testing = ref(false);
const testMsg = ref('');
const questions = ref<QuestionRow[]>([]);
const generating = ref(false);

function fill(v: Settings): void {
  s.value = v;
  baseUrl.value = v.base_url ?? '';
  model.value = v.model ?? '';
  limit.value = v.daily_limit ?? 50;
  switchOn.value = !!v.switch_on;
  helperPosts.value = !!v.helper_posts;
  helperComments.value = !!v.helper_comments;
  apiKey.value = '';
}

async function load(): Promise<void> {
  try {
    fill(await apiGet<Settings>('/admin/ai/settings'));
    const q = await apiGet<{ items: QuestionRow[] }>('/admin/ai/questions');
    questions.value = q.items ?? [];
  } catch (err) {
    toast.error(errorMessage(err, '小助手的设置没读出来，再试一次'));
  }
}

async function save(): Promise<void> {
  if (saving.value) return;
  saving.value = true;
  try {
    const body: Record<string, unknown> = {
      enabled: switchOn.value,
      base_url: baseUrl.value.trim(),
      model: model.value.trim(),
      daily_limit: Math.max(0, Math.min(100000, Math.floor(Number(limit.value) || 0))),
      helper_posts: helperPosts.value,
      helper_comments: helperComments.value,
    };
    if (apiKey.value.trim()) body.api_key = apiKey.value.trim();
    fill(await apiPut<Settings>('/admin/ai/settings', body));
    toast.success('已保存');
  } catch (err) {
    toast.error(errorMessage(err, '没保存成功，再试一次'));
  } finally {
    saving.value = false;
  }
}

const clearAsk = ref(false);

async function clearKey(): Promise<void> {
  clearAsk.value = false;
  try {
    fill(await apiPut<Settings>('/admin/ai/settings', { api_key: '' }));
    toast.success('已清掉');
  } catch (err) {
    toast.error(errorMessage(err, '没清掉，再试一次'));
  }
}

async function testConn(): Promise<void> {
  if (testing.value) return;
  testing.value = true;
  testMsg.value = '';
  try {
    const r = await apiPost<{ ok: boolean; latency_ms?: number; error?: string }>('/admin/ai/test', {});
    testMsg.value = r.ok
      ? `连通了，用时 ${r.latency_ms ?? '?'} 毫秒`
      : r.error === 'not_configured'
        ? '还没填好地址和模型，先保存再试'
        : `没连上：${r.error ?? '请检查地址、Key 和模型名'}`;
  } catch (err) {
    testMsg.value = errorMessage(err, '没连上，请检查地址和网络');
  } finally {
    testing.value = false;
  }
}

async function generate(): Promise<void> {
  if (generating.value) return;
  generating.value = true;
  try {
    const r = await apiPost<{ status: string; added: number }>('/admin/ai/questions/generate', {});
    if (r.status === 'generated') toast.success(`新补了 ${r.added} 道题`);
    else toast.error('这次没生成成功，稍后再试');
    await load();
  } catch (err) {
    toast.error(errorMessage(err, '没生成成功，稍后再试'));
  } finally {
    generating.value = false;
  }
}

async function setDisabled(q: QuestionRow, disabled: boolean): Promise<void> {
  try {
    await apiPost(`/admin/ai/questions/${q.uid}/status`, { disabled });
    q.disabled = disabled;
  } catch (err) {
    toast.error(errorMessage(err, '没改成功，再试一次'));
  }
}

async function loadCopy(): Promise<void> {
  copyLoading.value = true;
  try {
    const r = await apiGet<{ items: CopyRow[] }>(`/admin/ai/content?kind=${copyKind.value}`);
    copyItems.value = r.items ?? [];
  } catch (err) {
    toast.error(errorMessage(err, '没读出来，再试一次'));
  } finally {
    copyLoading.value = false;
  }
}
async function pickKind(k: string): Promise<void> {
  copyKind.value = k;
  await loadCopy();
}
async function generateCopy(): Promise<void> {
  if (copyGenerating.value || copyKind.value === 'helper_post') return;
  copyGenerating.value = true;
  try {
    const r = await apiPost<{ status: string; added: number }>('/admin/ai/content/generate', { kind: copyKind.value });
    if (r.status === 'generated') toast.success(`新补了 ${r.added} 条`);
    else if (r.status === 'enough') toast.info('这一类已经够用了');
    else toast.error('这次没生成成功，稍后再试');
    await loadCopy();
  } catch (err) {
    toast.error(errorMessage(err, '没生成成功，稍后再试'));
  } finally {
    copyGenerating.value = false;
  }
}
async function setCopyDisabled(c: CopyRow, disabled: boolean): Promise<void> {
  try {
    await apiPost(`/admin/ai/content/${c.id}/status`, { disabled });
    c.disabled = disabled;
  } catch (err) {
    toast.error(errorMessage(err, '没改成功，再试一次'));
  }
}
async function loadFlags(): Promise<void> {
  try {
    const r = await apiGet<{ items: FlagRow[] }>('/admin/ai/flags?status=open');
    flags.value = r.items ?? [];
  } catch (err) {
    toast.error(errorMessage(err, '没读出来，再试一次'));
  }
}
async function resolveFlag(f: FlagRow, status: 'dismissed' | 'handled'): Promise<void> {
  try {
    await apiPost(`/admin/ai/flags/${f.id}/status`, { status });
    flags.value = flags.value.filter((x) => x.id !== f.id);
  } catch (err) {
    toast.error(errorMessage(err, '没改成功，再试一次'));
  }
}
async function loadWeekly(): Promise<void> {
  try {
    const r = await apiGet<{ items: WeekRow[] }>('/admin/ai/weekly');
    weekly.value = r.items ?? [];
  } catch (err) {
    toast.error(errorMessage(err, '没读出来，再试一次'));
  }
}
const pct = (v: number | null): string => (v == null ? '—' : `${Math.round(v * 100)}%`);

onMounted(() => {
  void load();
  void loadCopy();
  void loadFlags();
  void loadWeekly();
});
</script>

<template>
  <section class="card section">
    <h2 class="t">小助手设置</h2>
    <p class="muted sub">小助手会补每日一问的题、在节日发一条公开的短帖。它只看公开内容和统计数字，看不到情侣内容和私密内容。</p>

    <label class="label" for="ah-url">地址</label>
    <input id="ah-url" v-model="baseUrl" class="field" placeholder="例如 http://127.0.0.1:3425/v1" inputmode="url" autocomplete="off" />

    <label class="label" for="ah-key">Key</label>
    <input
      id="ah-key"
      v-model="apiKey"
      class="field"
      type="password"
      autocomplete="new-password"
      :placeholder="s?.api_key_set ? `已保存 ${s.api_key_masked}，不改就留空` : '没有可以留空'"
    />
    <p v-if="s?.api_key_unreadable" class="warn sub">之前保存的 Key 读不出来了，请重新填一次。</p>
    <div v-if="s?.api_key_set && clearAsk" class="row" role="alert">
      <span class="sub">清掉后小助手会停下来。</span>
      <button class="btn btn-ghost" type="button" @click="clearAsk = false">取消</button>
      <button class="btn btn-ghost danger-text" type="button" @click="clearKey">确定清掉</button>
    </div>
    <button v-else-if="s?.api_key_set" class="btn btn-ghost link" type="button" @click="clearAsk = true">清掉已保存的 Key</button>

    <label class="label" for="ah-model">模型</label>
    <input id="ah-model" v-model="model" class="field" placeholder="模型名" autocomplete="off" />

    <label class="label" for="ah-limit">每天最多用几次</label>
    <input id="ah-limit" v-model.number="limit" class="field" type="number" min="0" max="100000" inputmode="numeric" />
    <p v-if="s" class="muted sub">今天已经用了 {{ s.used_today }} 次。</p>

    <div class="sw-row">
      <div class="sw-txt"><b>开启小助手</b><span class="muted sub">关掉后，补题和发帖都会停下</span></div>
      <button class="sw" type="button" role="switch" :aria-checked="switchOn" aria-label="开启小助手" :class="{ on: switchOn }" @click="switchOn = !switchOn"><i /></button>
    </div>
    <div class="sw-row">
      <div class="sw-txt"><b>节日发短帖</b><span class="muted sub">节日、节气发一条公开的问候，每天最多一条</span></div>
      <button class="sw" type="button" role="switch" :aria-checked="helperPosts" aria-label="节日发短帖" :class="{ on: helperPosts }" @click="helperPosts = !helperPosts"><i /></button>
    </div>
    <div class="sw-row">
      <div class="sw-txt"><b>广场回帖</b><span class="muted sub">在公开帖下温和回一句，每天最多三条</span></div>
      <button class="sw" type="button" role="switch" :aria-checked="helperComments" aria-label="广场回帖" :class="{ on: helperComments }" @click="helperComments = !helperComments"><i /></button>
    </div>

    <div class="acts">
      <button class="btn btn-primary" type="button" :disabled="saving" @click="save">{{ saving ? '保存中…' : '保存' }}</button>
      <button class="btn" type="button" :disabled="testing" @click="testConn">{{ testing ? '测试中…' : '测试连接' }}</button>
    </div>
    <p v-if="testMsg" class="sub" role="status">{{ testMsg }}</p>
  </section>

  <section class="card section">
    <h2 class="t">小助手生成的内容</h2>
    <div class="head">
      <h3 class="t2">每日一问的补题 <span class="muted sub">还剩 {{ s?.unused_questions ?? 0 }} 道没用过</span></h3>
      <button class="btn btn-ghost" type="button" :disabled="generating || !s?.enabled" @click="generate">{{ generating ? '生成中…' : '现在补 20 道' }}</button>
    </div>
    <p v-if="!questions.length" class="muted sub">还没有小助手补的题。</p>
    <ul v-else class="qs">
      <li v-for="q in questions" :key="q.uid" class="q" :class="{ off: q.disabled }">
        <span class="q-text">{{ q.text }}</span>
        <span class="muted sub">{{ q.used_days > 0 ? `问过 ${q.used_days} 天` : '还没问过' }}</span>
        <button class="btn btn-ghost" type="button" @click="setDisabled(q, !q.disabled)">{{ q.disabled ? '恢复' : '停用' }}</button>
      </li>
    </ul>
  </section>

  <section class="card section">
    <h2 class="t">文案库</h2>
    <p class="muted sub">小助手提前写好存在这里：通知的说法和写作的起笔提示。停用的不会再被选中；这一类没有可用的，就用内置的。</p>
    <div class="kinds" role="tablist" aria-label="文案类别">
      <button
        v-for="k in COPY_KINDS"
        :key="k.key"
        class="kind"
        :class="{ on: copyKind === k.key }"
        type="button"
        role="tab"
        :aria-selected="copyKind === k.key"
        @click="pickKind(k.key)"
      >{{ k.label }}</button>
    </div>
    <div class="head">
      <span class="muted sub">共 {{ copyItems.length }} 条，在用 {{ copyItems.filter((c) => !c.disabled).length }} 条</span>
      <button class="btn btn-ghost" type="button" :disabled="copyGenerating || !s?.enabled" @click="generateCopy">{{ copyGenerating ? '生成中…' : '现在补一批' }}</button>
    </div>
    <p v-if="!copyItems.length" class="muted sub">{{ copyLoading ? '读取中…' : '这一类还没有存稿。' }}</p>
    <ul v-else class="qs">
      <li v-for="c in copyItems" :key="c.id" class="q" :class="{ off: c.disabled }">
        <span class="q-text">{{ c.text }}</span>
        <button class="btn btn-ghost" type="button" @click="setCopyDisabled(c, !c.disabled)">{{ c.disabled ? '恢复' : '停用' }}</button>
      </li>
    </ul>
  </section>

  <section class="card section">
    <h2 class="t">待看的公开内容</h2>
    <p class="muted sub">小助手觉得可能是广告或不友好的公开内容。只是提醒你看一眼，不会删除，也不会通知作者。</p>
    <p v-if="!flags.length" class="muted sub">现在没有需要看的。</p>
    <ul v-else class="qs">
      <li v-for="f in flags" :key="f.id" class="q fl">
        <div class="fl-main">
          <span class="muted sub">{{ f.category === 'ad' ? '像广告' : '语气不太友好' }} · {{ f.author?.nickname || '已注销' }} · {{ f.reason }}</span>
          <router-link v-if="f.excerpt !== null" class="q-text" :to="`/e/${f.entry_uid}`">{{ f.excerpt }}</router-link>
          <span v-else class="q-text muted">这一条已经删除或不再公开了</span>
        </div>
        <div class="fl-acts">
          <button class="btn btn-ghost" type="button" @click="resolveFlag(f, 'dismissed')">没问题</button>
          <button class="btn btn-ghost" type="button" @click="resolveFlag(f, 'handled')">我处理了</button>
        </div>
      </li>
    </ul>
  </section>

  <section class="card section">
    <h2 class="t">每周小结</h2>
    <p class="muted sub">每周一生成，只用数字，不看任何人写的内容。只有你能看到。</p>
    <p v-if="!weekly.length" class="muted sub">还没有小结，第一份会在下周一后出现。</p>
    <article v-for="w in weekly" :key="w.week_start" class="wk">
      <h3 class="t2">{{ w.stats.week_start }} 至 {{ w.stats.week_end }}</h3>
      <p class="wk-nums">
        活跃 {{ w.stats.active_couples }}/{{ w.stats.total_couples }} 对 · 新帖 {{ w.stats.new_posts }}（公开 {{ w.stats.new_public_posts }}）·
        一问一答答完 {{ pct(w.stats.qa_completion_rate) }} · 新注册 {{ w.stats.new_users }} · 出错 {{ w.stats.errors_5xx }} 次
      </p>
      <ol class="sug">
        <li v-for="(t, i) in w.suggestions" :key="i">{{ t }}</li>
      </ol>
    </article>
  </section>
</template>

<style scoped>
.section { padding: var(--sp-14); display: flex; flex-direction: column; gap: var(--sp-10); }
.t { font-size: var(--fs-15); margin: 0; }
.t2 { font-size: var(--fs-body-s); margin: 0; }
.sub { font-size: var(--fs-caption); }
.warn { color: var(--color-danger); }
.link { align-self: flex-start; min-height: 44px; }
.acts { display: flex; gap: var(--sp-8); flex-wrap: wrap; }
.sw-row { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-12); min-height: 52px; }
.sw-txt { display: flex; flex-direction: column; gap: var(--sp-2); min-width: 0; }
.sw::before { content: ''; position: absolute; inset: -6px -2px; }
.sw { position: relative; flex: none; width: 52px; height: 32px; border-radius: 999px; border: 1px solid var(--color-line-ctl); background: var(--color-sunken); cursor: pointer; padding: 0; }
.sw i { position: absolute; top: 3px; left: 3px; width: 24px; height: 24px; border-radius: 50%; background: var(--color-card); border: 1px solid var(--color-line-ctl); transition: transform var(--t-fast, 0.15s) ease; }
.sw.on { background: var(--color-a-ink); border-color: var(--color-a-ink); }
.sw.on i { transform: translateX(20px); border-color: transparent; }
.head { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-8); flex-wrap: wrap; }
.qs { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--sp-6); max-height: 420px; overflow-y: auto; overscroll-behavior: contain; }
.q { display: flex; align-items: center; gap: var(--sp-8); flex-wrap: wrap; padding: var(--sp-8) 0; border-top: 1px solid var(--color-line); }
.q-text { flex: 1 1 200px; min-width: 0; font-size: var(--fs-body-s); }
.q.off .q-text { color: var(--color-ink-2); text-decoration: line-through; }
.kinds { display: flex; gap: var(--sp-6); flex-wrap: wrap; }
.kind { min-height: 44px; padding: 0 var(--sp-12); border-radius: 999px; border: 1px solid var(--color-line-ctl); background: var(--color-card); color: var(--color-ink); cursor: pointer; font-size: var(--fs-13); }
.kind.on { background: var(--color-a-ink); border-color: var(--color-a-ink); color: var(--color-card); }
.fl-main .q-text { flex: none; }
.fl-acts { flex: 1 1 100%; display: flex; gap: var(--sp-8); }
.fl-main { flex: 1 1 100%; min-width: 0; display: flex; flex-direction: column; gap: var(--sp-2); }
.wk-nums { font-size: var(--fs-15); margin: 0; font-variant-numeric: tabular-nums; }
.q .btn { min-height: 44px; min-width: 64px; }
.wk { padding: var(--sp-8) 0; border-top: 1px solid var(--color-line); display: flex; flex-direction: column; gap: var(--sp-4); }
.sug { margin: 0; padding-left: var(--sp-20); font-size: var(--fs-body-s); display: flex; flex-direction: column; gap: var(--sp-4); }
@media (prefers-reduced-motion: reduce) { .sw i { transition: none; } }
</style>
