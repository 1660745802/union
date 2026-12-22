<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '../api/client.js';
import type { Entry, ListPage } from '../api/types.js';
import { useAuthStore } from '../stores/auth.js';
import { useCouple } from '../composables/couple.js';
import { errorMessage, useToast } from '../composables/toast.js';
import EntryCard from '../components/EntryCard.vue';
import Composer from '../components/Composer.vue';
import HomeHero from '../components/HomeHero.vue';
import EmptyState from '../components/EmptyState.vue';
import TodayMiniCards from '../components/TodayMiniCards.vue';
import OnThisDayCard from '../components/OnThisDayCard.vue';

type Scope = 'timeline' | 'me' | 'square';

const props = defineProps<{ scope?: 'me' | 'square' }>();
const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
// 一问卡两列头像：ta 的名字与头像来自共享的情侣状态
const { partner: couplePartner, refresh: refreshCouple } = useCouple();
const partnerName = computed(() => couplePartner.value?.nickname ?? 'ta');
const partnerAvatar = computed(() => couplePartner.value?.avatar_attachment_uid ?? null);
void refreshCouple();
const toast = useToast();

const scope = computed<Scope>(() => props.scope ?? 'timeline');
const items = ref<Entry[]>([]);
const cursor = ref<string | null>(null);
const loading = ref(false);
const done = ref(false);
const failed = ref('');
const composeOpen = ref(false);
// 发布器的 #标签补全：按出现次数从多到少
const knownTags = computed(() => {
  const n = new Map<string, number>();
  for (const e of items.value) for (const t of e.tags ?? []) n.set(t, (n.get(t) ?? 0) + 1);
  return [...n.entries()].sort((x, y) => y[1] - x[1]).map(([t]) => t);
});
const freshUid = ref<string | null>(null);
const stampUid = ref<string | null>(null);
const heroRef = ref<InstanceType<typeof HomeHero> | null>(null);
const miniRef = ref<InstanceType<typeof TodayMiniCards> | null>(null);

const TABS: { key: Scope; label: string; to: string }[] = [
  { key: 'timeline', label: '并集', to: '/' },
  { key: 'me', label: '我的', to: '/me-space' },
  { key: 'square', label: '广场', to: '/square' },
];
const tabIndex = computed(() => Math.max(0, TABS.findIndex((t) => t.key === scope.value)));

const needsLogin = computed(() => !auth.user);

function endpoint(): string {
  switch (scope.value) {
    case 'me':
      return '/entries';
    case 'square':
      return '/feed';
    default:
      return '/timeline';
  }
}

function query(cursorVal: string | null): Record<string, string | number> {
  const q: Record<string, string | number> = { limit: 20 };
  if (cursorVal) q.cursor = cursorVal;
  if (scope.value === 'me') q.scope = 'me';
  if (scope.value === 'square') q.scope = 'public';
  return q;
}

let loadSeq = 0;
let loadCtrl: AbortController | null = null;

async function load(reset = false): Promise<void> {
  if (!reset && loading.value) return;
  if (reset) {
    loadCtrl?.abort();
    items.value = [];
    cursor.value = null;
    done.value = false;
    failed.value = '';
  }
  const seq = ++loadSeq;
  const ctrl = new AbortController();
  loadCtrl = ctrl;
  loading.value = true;
  try {
    const page = await api<ListPage<Entry>>(endpoint(), { query: query(cursor.value), signal: ctrl.signal });
    if (seq !== loadSeq) return;
    items.value = reset ? page.items : [...items.value, ...page.items];
    cursor.value = page.next_cursor;
    done.value = !page.next_cursor;
  } catch (err) {
    if (seq !== loadSeq || (err instanceof DOMException && err.name === 'AbortError')) return;
    if (reset) failed.value = errorMessage(err, '没加载出来，再试一次');
    else toast.error(errorMessage(err, '没加载出来，再试一次'));
    done.value = true;
  } finally {
    if (seq === loadSeq) loading.value = false;
  }
}

onBeforeUnmount(() => {
  loadCtrl?.abort();
});

function openCompose(): void {
  composeOpen.value = true;
}
function onCreated(entry: Entry): void {
  composeOpen.value = false;
  if (entry.kind === 'comment') return;
  freshUid.value = entry.uid;
  items.value = [entry, ...items.value];
  // 发布落入盖章（VISUAL-UPGRADE §8）：卡片先以 dropin 落入，随后浮出金色「已存」章。
  window.setTimeout(() => {
    stampUid.value = entry.uid;
    window.setTimeout(() => {
      if (stampUid.value === entry.uid) stampUid.value = null;
    }, 1700);
  }, 450);
  void heroRef.value?.reload?.();
  void miniRef.value?.reload?.();
}

function onChanged(entry: Entry): void {
  items.value = items.value.map((e) => (e.uid === entry.uid ? entry : e));
}

function onDeleted(uid: string): void {
  items.value = items.value.filter((e) => e.uid !== uid);
}

const emptyCopy = computed(() => {
  if (scope.value === 'square') {
    return { art: 'empty-plaza', title: '广场还很安静', text: '写一页公开的，让大家认识你。', action: '写一页' };
  }
  if (scope.value === 'me') {
    return { art: 'empty-timeline', title: '我的一页还空着', text: '有些话只想自己留着，就写在这里。', action: '写一页' };
  }
  return { art: 'empty-timeline', title: '这里还空着', text: '写下今天的一件小事，就从第一页开始。', action: '写一页' };
});
function onEmptyAction(): void {
  openCompose();
}

function onQueryCompose(): void {
  if (route.query.compose === '1') {
    composeOpen.value = true;
    void router.replace({ path: route.path });
  }
}

watch(
  () => scope.value,
  () => {
    composeOpen.value = false;
    freshUid.value = null;
    if (!needsLogin.value) void load(true);
  },
);

onMounted(() => {
  onQueryCompose();
  if (!needsLogin.value) void load(true);
});
watch(() => route.query.compose, onQueryCompose);
</script>

<template>
  <div class="page" :class="`scope-${scope}`">
    <template v-if="scope === 'timeline'">
      <HomeHero ref="heroRef" @compose="openCompose" />
      <div v-if="auth.user" class="rail-scroll fade-r" aria-label="今天的其他小事">
        <TodayMiniCards ref="miniRef" />
      </div>
    </template>

    <nav class="tabs" :aria-label="scope === 'timeline' ? '时间轴筛选' : '空间切换'">
      <div class="tabs-inner" :style="{ '--ti': tabIndex, '--tn': TABS.length }">
        <router-link v-for="t in TABS" :key="t.key" :to="t.to" class="tab" :class="{ on: scope === t.key }" :aria-current="scope === t.key ? 'page' : undefined">
          {{ t.label }}
        </router-link>
        <span class="tab-slider" aria-hidden="true"></span>
      </div>
    </nav>

    <EmptyState
      v-if="needsLogin"
      art="logo-mark"
      title="先登录，再写下你们的第一页"
      text="登录后，你的每一页都会稳稳地留在这里。"
      action-label="登录"
      action-to="/login"
      secondary-label="还没有账号？注册"
      secondary-to="/register"
    />

    <template v-else>
      <button v-if="scope === 'timeline' || scope === 'me'" type="button" class="entry-bar" @click="openCompose">
        <span class="entry-bar-txt">今天想记点什么？</span>
        <span class="entry-bar-cta"><span aria-hidden="true">✎</span> 写一页</span>
      </button>

      <OnThisDayCard v-if="scope === 'timeline'" />

      <!-- 首屏骨架 -->
      <div v-if="loading && !items.length" class="list masonry" aria-busy="true" aria-label="正在加载">
        <div v-for="n in 4" :key="n" class="masonry-item skel-card">
          <div class="skel" :style="{ height: n % 2 ? '120px' : '150px' }"></div>
          <div class="skel line" style="width: 40%"></div>
          <div class="skel line" style="width: 85%"></div>
          <div class="skel line" style="width: 60%"></div>
        </div>
      </div>

      <EmptyState
        v-else-if="failed"
        art="empty-timeline"
        title="这一页没加载出来"
        :text="failed"
        action-label="重试"
        @action="load(true)"
      />

      <EmptyState
        v-else-if="!loading && !items.length"
        :art="emptyCopy.art"
        :title="emptyCopy.title"
        :text="emptyCopy.text"
        :action-label="emptyCopy.action"
        @action="onEmptyAction"
      />

      <div v-if="items.length" class="list masonry">
        <EntryCard
          v-for="(e, idx) in items"
          :key="e.uid"
          class="masonry-item"
          :class="{ dropin: e.uid === freshUid, 'just-stamped': e.uid === stampUid }"
          :style="e.uid === freshUid ? undefined : { '--i': Math.min(idx, 8) }"
          :entry="e"
          :me-uid="auth.user?.uid ?? null"
          :me-name="auth.user?.nickname"
          :me-avatar="auth.user?.avatar_attachment_uid"
          :other-name="partnerName"
          :other-avatar="partnerAvatar"
          @changed="onChanged"
          @deleted="onDeleted"
        />
      </div>

      <button v-if="cursor" class="btn more" type="button" :disabled="loading" @click="load(false)">
        {{ loading ? '加载中…' : '加载更多' }}
      </button>
      <p v-else-if="items.length > 0" class="muted end">到底了 · 日子还在继续</p>
    </template>

    <Teleport to="body">
      <Composer v-if="composeOpen" auto-focus :known-tags="knownTags" @created="onCreated" @close="composeOpen = false" />
    </Teleport>
  </div>
</template>

<style scoped>
.page {
  max-width: 920px;
  margin: 0 auto;
  padding: var(--sp-14) var(--sp-14) var(--sp-40);
  display: flex;
  flex-direction: column;
  gap: var(--sp-16);
}
.rail-scroll {
  display: flex;
  gap: var(--sp-10);
  overflow-x: auto;
  scroll-snap-type: x mandatory;
  -webkit-overflow-scrolling: touch;
  margin: 0 -14px;
  padding: var(--sp-2) var(--sp-14) var(--sp-6);
  scrollbar-width: none;
}
.rail-scroll::-webkit-scrollbar {
  display: none;
}
.rail-scroll > :deep(.minis) {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(200px, 74%);
  gap: var(--sp-10);
}
.tabs {
  position: relative;
}
.tabs-inner {
  position: relative;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  border-bottom: 1px solid var(--color-line);
}
.tab {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: var(--sp-6) var(--sp-4) var(--sp-12);
  font-size: var(--fs-15);
  color: var(--color-ink-2);
  text-decoration: none;
  text-align: center;
  transition: color 180ms var(--e-out);
}
.tab.on {
  color: var(--color-ink);
  font-weight: 600;
}
.tab-slider {
  position: absolute;
  left: 0;
  bottom: -1px;
  width: calc(100% / var(--tn, 3));
  height: 2px;
  pointer-events: none;
  transform: translateX(calc(var(--ti, 0) * 100%));
  transition: transform 300ms var(--e-out);
}
.tab-slider::after {
  content: '';
  display: block;
  width: 28px;
  height: 2px;
  margin: 0 auto;
  border-radius: 2px;
  background: linear-gradient(90deg, var(--color-a) 0 50%, var(--color-b) 50% 100%);
}
.entry-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-12);
  width: 100%;
  min-height: 56px;
  padding: var(--sp-8) var(--sp-10) var(--sp-8) var(--sp-22);
  border: 0;
  border-radius: var(--r-card);
  background: var(--color-card);
  box-shadow: var(--sh-card);
  color: var(--color-ink-2);
  font-family: var(--font-serif);
  font-size: var(--fs-title-3);
  text-align: left;
  cursor: pointer;
  transition: box-shadow 200ms var(--e-out), transform 200ms var(--e-out);
}
.entry-bar:hover {
  box-shadow: var(--sh-hover);
  transform: translateY(-1px);
}
.entry-bar-cta {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-6);
  min-height: 40px;
  padding: 0 var(--sp-16);
  border-radius: var(--r-pill);
  background: var(--color-a-ink);
  color: var(--color-on-primary);
  font-family: var(--font-sans);
  font-size: var(--fs-body-s);
  font-weight: 600;
  white-space: nowrap;
  flex: none;
}
.list.masonry {
  columns: 1;
  column-gap: var(--sp-18);
}
.masonry-item {
  break-inside: avoid;
  margin-bottom: var(--sp-18);
  display: block;
}
.skel-card {
  padding: var(--sp-14);
  border-radius: var(--r-card);
  background: var(--color-card);
  box-shadow: var(--sh-card);
}
.skel-card .line {
  height: 12px;
  margin-top: var(--sp-10);
  border-radius: 6px;
}
.more {
  align-self: center;
}
.end {
  text-align: center;
  font-size: var(--fs-caption);
  margin: 0;
}
/* 横向卡右侧 24px 渐隐，提示可以滑动（UI-REVIEW #12） */
.fade-r {
  position: relative;
}
.fade-r::after {
  content: '';
  position: absolute;
  top: 0;
  right: 0;
  bottom: 8px;
  width: 24px;
  pointer-events: none;
  background: linear-gradient(90deg, transparent, var(--color-paper));
}
@media (max-width: 640px) {
  .page {
    padding: var(--sp-10) var(--sp-14) calc(96px + env(safe-area-inset-bottom));
    gap: var(--sp-14);
  }
  .tab {
    font-size: var(--fs-body-s);
  }
}
@media (min-width: 1024px) {
  .rail-scroll {
    display: none;
  }
  .page {
    padding: var(--sp-24) var(--sp-32) var(--sp-56);
    max-width: 880px;
    gap: var(--sp-20);
  }
  /* 每列不小于 300px；放不下就单列（卡片 max 640） */
  .list.masonry {
    columns: 300px 2;
  }
  .masonry-item {
    max-width: 640px;
  }
}
@media (min-width: 1400px) {
  .list.masonry {
    columns: 300px 3;
  }
}
</style>
