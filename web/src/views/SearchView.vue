<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { apiGet } from '../api/client.js';
import type { Entry, ListPage } from '../api/types.js';
import { useAuthStore } from '../stores/auth.js';
import { errorMessage, useToast } from '../composables/toast.js';
import EntryCard from '../components/EntryCard.vue';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const toast = useToast();

const q = ref(String(route.query.q ?? ''));
const items = ref<Entry[]>([]);
const searched = ref(false);
const busy = ref(false);

async function run(): Promise<void> {
  const term = q.value.trim();
  if (!term) return;
  busy.value = true;
  try {
    const page = await apiGet<ListPage<Entry>>('/search', { q: term, limit: 30 });
    items.value = page.items;
    searched.value = true;
    void router.replace({ query: { q: term } });
  } catch (err) {
    toast.error(errorMessage(err, '没搜到，再试一次'));
  } finally {
    busy.value = false;
  }
}

function onTag(tag: string): void {
  q.value = `#${tag}`;
  void run();
}

onMounted(() => {
  if (q.value) void run();
});
</script>

<template>
  <div class="page">
    <h1 class="h">搜索</h1>
    <form class="row" @submit.prevent="run">
      <input v-model="q" class="field grow" placeholder="搜正文、标题或 #标签" />
      <button class="btn btn-primary" type="submit" :disabled="busy">搜</button>
    </form>

    <p v-if="!searched" class="muted hint">只搜你自己、ta，和你写过的公开内容。</p>
    <p v-else-if="!items.length" class="muted hint">没有找到「{{ q }}」</p>

    <div class="list">
      <EntryCard
        v-for="e in items"
        :key="e.uid"
        :entry="e"
        :me-uid="auth.user?.uid ?? null"
        @changed="(c) => (items = items.map((x) => (x.uid === c.uid ? c : x)))"
        @deleted="(uid) => (items = items.filter((x) => x.uid !== uid))"
        @tag="onTag"
      />
    </div>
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
.row {
  display: flex;
  gap: var(--sp-8);
}
.grow {
  flex: 1;
}
.hint {
  font-size: var(--fs-13);
  margin: 0;
}
.list {
  display: flex;
  flex-direction: column;
  gap: var(--sp-10);
}
</style>
