<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { apiDelete, apiGet, apiPost } from '../api/client.js';
import type { Entry, ProfileResult } from '../api/types.js';
import { useAuthStore } from '../stores/auth.js';
import { formatDateWd } from '../composables/time.js';
import { errorMessage, useToast } from '../composables/toast.js';
import Avatar from '../components/Avatar.vue';
import EntryCard from '../components/EntryCard.vue';

const route = useRoute();
const auth = useAuthStore();
const toast = useToast();
const data = ref<ProfileResult | null>(null);
const items = ref<Entry[]>([]);
const cursor = ref<string | null>(null);
const loading = ref(false);
const busy = ref(false);

const username = computed(() => String(route.params.username ?? ''));
const relationLabel = computed(() => {
  switch (data.value?.relation) {
    case 'self':
      return '这是我的主页';
    case 'couple':
      return '已绑定情侣';
    case 'blocked':
      return '无法查看（已屏蔽）';
    default:
      return '';
  }
});

async function load(reset = false): Promise<void> {
  if (loading.value) return;
  if (reset) {
    items.value = [];
    cursor.value = null;
  }
  loading.value = true;
  try {
    const res = await apiGet<ProfileResult>(`/users/${encodeURIComponent(username.value)}`, { cursor: cursor.value ?? undefined, limit: 20 });
    data.value = res;
    items.value = reset ? res.entries : [...items.value, ...res.entries];
    cursor.value = res.next_cursor;
  } catch (err) {
    toast.error(errorMessage(err, '没加载出来，再试一次'));
  } finally {
    loading.value = false;
  }
}

async function act(fn: () => Promise<unknown>, ok: string): Promise<void> {
  if (busy.value || !data.value) return;
  busy.value = true;
  try {
    await fn();
    await load(true);
    toast.success(ok);
  } catch (err) {
    toast.error(errorMessage(err, '没成功，再试一次'));
  } finally {
    busy.value = false;
  }
}

const block = () => data.value && act(() => apiPost('/blocks', { uid: data.value!.user.uid }), '已屏蔽');

onMounted(() => load(true));
watch(username, () => {
  data.value = null;
  void load(true);
});
</script>

<template>
  <div class="page">
    <router-link class="back" to="/">‹ 返回</router-link>

    <template v-if="data">
      <header class="card head">
        <Avatar :name="data.user.nickname" :uid="data.user.avatar_attachment_uid" :seed="data.user.username" :size="62" />
        <div class="head-text">
          <h1 class="h">{{ data.user.nickname }}</h1>
          <p class="muted handle">@{{ data.user.username }}</p>
          <p v-if="data.user.bio" class="bio">{{ data.user.bio }}</p>
          <p class="muted sub">
            {{ relationLabel }}
            <template v-if="data.relation === 'couple' && data.couple_start_date">
              · 自 {{ formatDateWd(new Date(data.couple_start_date)) }}
            </template>
            · {{ data.stats.entries }} 页
          </p>
        </div>
        <div class="head-actions">
          <router-link v-if="data.relation === 'self'" class="btn" to="/me">编辑资料</router-link>
          <template v-else-if="data.relation === 'blocked'">
            <button class="btn btn-danger" type="button" @click="act(() => apiDelete(`/blocks/${data!.user.uid}`), '已取消屏蔽')">取消屏蔽</button>
          </template>
          <template v-else>
            <button class="btn btn-ghost" type="button" @click="block">屏蔽</button>
          </template>
        </div>
      </header>

      <div v-if="!items.length" class="card empty">
        <p class="muted">{{ data.relation === 'blocked' ? '看不到 ta 写的了' : 'ta 还没有写什么' }}</p>
      </div>

      <div class="list">
        <EntryCard v-for="e in items" :key="e.uid" :entry="e" :me-uid="auth.user?.uid ?? null" @changed="(c) => (items = items.map((x) => (x.uid === c.uid ? c : x)))" @deleted="(uid) => (items = items.filter((x) => x.uid !== uid))" />
      </div>

      <button v-if="cursor" class="btn more" type="button" :disabled="loading" @click="load(false)">
        {{ loading ? '加载中…' : '加载更多' }}
      </button>
    </template>
  </div>
</template>

<style scoped>
.page {
  max-width: 620px;
  margin: 0 auto;
  padding: var(--sp-14) var(--sp-14) var(--sp-30);
  display: flex;
  flex-direction: column;
  gap: var(--sp-12);
}
.back {
  color: var(--color-ink-2);
  text-decoration: none;
  font-size: var(--fs-body-s);
}
.head {
  padding: var(--sp-16);
  display: flex;
  gap: var(--sp-14);
  align-items: flex-start;
}
.head-text {
  flex: 1;
  min-width: 0;
}
.handle {
  margin: var(--sp-2) 0 0;
  font-size: var(--fs-13);
}
.bio {
  margin: var(--sp-8) 0 0;
  font-size: var(--fs-13);
  line-height: 1.6;
}
.sub {
  margin: var(--sp-8) 0 0;
  font-size: var(--fs-caption);
}
.head-actions {
  display: flex;
  flex-direction: column;
  gap: var(--sp-8);
  align-items: flex-end;
}
.empty {
  padding: var(--sp-22);
  text-align: center;
}
.list {
  display: flex;
  flex-direction: column;
  gap: var(--sp-10);
}
.more {
  align-self: center;
}
</style>
