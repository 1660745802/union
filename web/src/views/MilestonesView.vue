<script setup lang="ts">
// 关系里程碑自动回顾（A2）：第 100/365/520/1000 天、周年与重复纪念日。
import { computed, onMounted, ref } from 'vue';
import { apiGet } from '../api/client.js';
import { errorMessage, useToast } from '../composables/toast.js';
import InlineError from '../components/InlineError.vue';
import MediaImg from '../components/MediaImg.vue';
import StatGrid from '../components/StatGrid.vue';

interface MilestoneItem {
  key: string;
  type: 'days' | 'couple_anniversary' | 'event_anniversary';
  title: string;
  date: string;
  days_until: number;
  reached: boolean;
  is_today: boolean;
  day?: number;
  years?: number;
}
interface MilestoneList {
  today: string;
  together: { days: number; day_number: number; start_date: string | null } | null;
  items: MilestoneItem[];
}
interface Recap {
  key: string;
  type: string;
  title: string;
  date: string;
  from: string;
  to: string;
  days_together: number;
  entry_count: number;
  photo_count: number;
  days_written: number;
  tags: Array<{ tag: string; count: number }>;
  photos: string[];
  wishes_done: number;
  question_days: number;
  quote_a: { uid: string; name: string; text: string } | null;
  quote_b: { uid: string; name: string; text: string } | null;
}

const toast = useToast();
const loading = ref(true);
const failed = ref(false);
const data = ref<MilestoneList | null>(null);
const tab = ref<'upcoming' | 'reached'>('upcoming');
const selected = ref<MilestoneItem | null>(null);
const recap = ref<Recap | null>(null);
const recapLoading = ref(false);

const upcoming = computed(() => (data.value?.items ?? []).filter((i) => !i.reached));
const reached = computed(() => (data.value?.items ?? []).filter((i) => i.reached).slice().reverse());
const shown = computed(() => (tab.value === 'upcoming' ? upcoming.value : reached.value));

async function load(): Promise<void> {
  loading.value = true;
  failed.value = false;
  try {
    data.value = await apiGet<MilestoneList>('/milestones');
    if (!upcoming.value.length && reached.value.length) tab.value = 'reached';
  } catch {
    failed.value = true;
  } finally {
    loading.value = false;
  }
}

async function open(item: MilestoneItem): Promise<void> {
  selected.value = item;
  recap.value = null;
  if (item.days_until > 0) return; // 还没到，不请求回顾
  recapLoading.value = true;
  try {
    recap.value = (await apiGet<{ recap: Recap }>(`/milestone-recap?key=${encodeURIComponent(item.key)}`)).recap;
  } catch (err) {
    toast.error(errorMessage(err, '没加载出来，再试一次'));
  } finally {
    recapLoading.value = false;
  }
}

function untilLabel(item: MilestoneItem): string {
  if (item.is_today) return '就是今天';
  if (item.days_until > 0) return `还有 ${item.days_until} 天`;
  return item.date;
}

onMounted(load);
</script>

<template>
  <div class="page">
    <h1 class="h">里程碑</h1>
    <p v-if="data?.together" class="muted sub">
      在一起第 {{ data.together.day_number }} 天 · 从 {{ data.together.start_date }} 开始
    </p>

    <InlineError v-if="failed" :busy="loading" @retry="load" />
    <p v-else-if="loading" class="muted sub">正在加载…</p>
    <template v-else-if="data">
      <p v-if="!data.together" class="muted sub">绑定后，这里会出现你们的里程碑和自动回顾。</p>
      <template v-else>
        <div class="seg ms-seg" role="radiogroup" aria-label="里程碑">
          <button type="button" role="radio" class="seg-btn" :aria-checked="tab === 'upcoming'" :class="{ on: tab === 'upcoming' }" @click="tab = 'upcoming'">即将到来</button>
          <button type="button" role="radio" class="seg-btn" :aria-checked="tab === 'reached'" :class="{ on: tab === 'reached' }" @click="tab = 'reached'">已经到达</button>
        </div>
        <p v-if="!shown.length" class="muted sub">这里还没有里程碑。</p>
        <div v-else class="list">
          <button
            v-for="item in shown"
            :key="item.key"
            type="button"
            class="card mcard"
            :class="{ on: selected?.key === item.key, today: item.is_today }"
            @click="open(item)"
          >
            <span class="grow">
              <span class="mtitle serif">{{ item.title }}</span>
              <span class="muted sub">{{ item.date }} · {{ untilLabel(item) }}</span>
            </span>
            <span v-if="item.reached" class="link-ish">{{ item.is_today ? '就是今天' : '看回顾' }}</span>
            <span v-else class="muted sub">还没到</span>
          </button>
        </div>

        <section v-if="selected" class="card section recap">
          <h2 class="t">{{ selected.title }}</h2>
          <p class="muted sub">{{ selected.date }}</p>
          <p v-if="selected.days_until > 0" class="muted sub">还没到这一天，到了再来看回顾。</p>
          <p v-else-if="recapLoading" class="muted sub">正在整理回顾…</p>
          <template v-else-if="recap">
            <StatGrid :items="[{ n: recap.days_together, label: '相伴天数' }, { n: recap.entry_count, label: '记录条数' }, { n: recap.photo_count, label: '照片张数' }, { n: recap.wishes_done, label: '完成小事' }]" />
            <p class="muted sub">{{ recap.from }} 至 {{ recap.to }} · 写过 {{ recap.days_written }} 天 · 一起答题 {{ recap.question_days }} 天</p>
            <p v-if="recap.tags.length" class="muted sub">高频标签：{{ recap.tags.map((t) => `#${t.tag}`).join(' ') }}</p>
            <div v-if="recap.photos.length" class="photos">
              <MediaImg v-for="uid in recap.photos" :key="uid" :uid="uid" alt="" />
            </div>
            <div v-if="recap.quote_a || recap.quote_b" class="quotes">
              <p v-if="recap.quote_a" class="quote">「{{ recap.quote_a.name }}：{{ recap.quote_a.text }}」</p>
              <p v-if="recap.quote_b" class="quote">「{{ recap.quote_b.name }}：{{ recap.quote_b.text }}」</p>
            </div>
          </template>
        </section>
      </template>
    </template>
  </div>
</template>

<style scoped>
.ms-seg { margin: var(--sp-12) 0; }
.list { display: flex; flex-direction: column; gap: var(--sp-8); }
.mcard { display: flex; align-items: center; gap: var(--sp-10); width: 100%; text-align: left; padding: var(--sp-12) var(--sp-14); cursor: pointer; color: inherit; }
.mcard.on { outline: 2px solid var(--color-a-ink); }
.mcard.today .mtitle { color: var(--color-a-ink); }
.mtitle { display: block; font-size: var(--fs-body); }
.recap { margin-top: var(--sp-14); }
.photos { display: grid; grid-template-columns: repeat(3, 1fr); gap: var(--sp-6); margin: var(--sp-10) 0; }
.photos :deep(img) { width: 100%; aspect-ratio: 1; object-fit: cover; border-radius: 8px; }
.quotes { display: flex; flex-direction: column; gap: var(--sp-6); margin-top: var(--sp-8); }
.quote { margin: 0; }
</style>
