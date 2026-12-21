<script setup lang="ts">
// P-C9 首页「N 年前的今天」：有内容才出现，没有就不占位（连加载骨架都不留）。
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { apiGet } from '../api/client.js';

interface Mem {
  uid: string;
  kind: string;
  title: string;
  content: string;
  author_name: string;
}
interface Data {
  day: string;
  years: { year: string; items: Mem[] }[];
}
const router = useRouter();
const data = ref<Data | null>(null);
const open = ref(false);
const thisYear = new Date().getFullYear();

onMounted(async () => {
  try {
    data.value = await apiGet<Data>('/on-this-day');
  } catch {
    data.value = null; // 失败也不占位：这是锦上添花，不该出现错误提示
  }
});
const years = computed(() => data.value?.years ?? []);
const head = computed(() => years.value[0] ?? null);
const total = computed(() => years.value.reduce((n, y) => n + y.items.length, 0));
const ago = (y: string): string => {
  const n = thisYear - Number(y);
  return n <= 0 ? '今年' : `${n} 年前`;
};
const text = (m: Mem): string => (m.title || m.content || '（一张照片）').replace(/\s+/g, ' ').slice(0, 60);
</script>

<template>
  <section v-if="head" class="otd card" aria-labelledby="otd-t">
    <button class="hd" type="button" :aria-expanded="open" @click="open = !open">
      <span id="otd-t" class="serif t">{{ ago(head.year) }}的今天</span>
      <span class="muted sub">{{ total }} 页 · {{ open ? '收起' : '翻翻看' }}</span>
    </button>
    <ul v-if="!open" class="peek">
      <li v-for="m in head.items.slice(0, 2)" :key="m.uid">
        <span class="muted sub">{{ m.author_name }}</span> {{ text(m) }}
      </li>
    </ul>
    <div v-else class="all">
      <div v-for="y in years" :key="y.year" class="yr">
        <p class="muted sub">{{ y.year }} 年</p>
        <p v-for="m in y.items" :key="m.uid" class="mem"><span class="muted sub">{{ m.author_name }}</span> {{ text(m) }}</p>
      </div>
      <button class="link" type="button" @click="router.push('/rituals?tab=memories')">去「回忆」看更多</button>
    </div>
  </section>
</template>

<style scoped>
.otd {
  padding: 4px 14px 10px;
}
.hd {
  width: 100%;
  min-height: 44px;
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  background: none;
  border: 0;
  text-align: left;
  cursor: pointer;
  color: inherit;
}
.t {
  font-size: 17px;
  font-weight: 600;
}
.sub {
  font-size: 12.5px;
}
.peek {
  list-style: none;
  margin: 0;
  padding: 0 0 4px;
  font-size: 14px;
  line-height: 1.6;
}
.all .mem {
  margin: 4px 0;
  font-size: 14px;
  line-height: 1.6;
}
.yr {
  margin-bottom: 8px;
}
.link {
  min-height: 44px;
  background: none;
  border: 0;
  color: var(--color-a-ink);
  text-decoration: underline;
  cursor: pointer;
}
</style>
