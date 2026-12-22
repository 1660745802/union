<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { apiGet, apiPost } from '../api/client.js';
import { useAuthStore } from '../stores/auth.js';
import { useCouple } from '../composables/couple.js';
import type { Entry } from '../api/types.js';
import { formatWhen } from '../composables/time.js';
import { errorMessage, useToast } from '../composables/toast.js';
import Avatar from '../components/Avatar.vue';
import EntryCard from '../components/EntryCard.vue';
import InlineError from '../components/InlineError.vue';
import { isHelperAuthor } from '../composables/helper.js';
import { ApiError } from '../api/client.js';

const route = useRoute();
const router = useRouter();
const toast = useToast();

const auth = useAuthStore();
const { partner: couplePartner, refresh: refreshCouple } = useCouple();
void refreshCouple();
const entry = ref<Entry | null>(null);
const comments = ref<Entry[]>([]);
const cursor = ref<string | null>(null);
const loadingMore = ref(false);
const draft = ref('');
const busy = ref(false);
const notFound = ref(false);
const loadErr = ref(false);
const loadingMain = ref(true);

type CommentPage = { items: Entry[]; next_cursor?: string | null };

async function load(): Promise<void> {
  const uid = String(route.params.uid ?? '');
  try {
    entry.value = await apiGet<Entry>(`/entries/${uid}`);
    // 详情页评论按时间倒序：最新在最上面，「查看更早的评论」往下翻
    const page = await apiGet<CommentPage>(`/entries/${uid}/comments?limit=20&order=desc`);
    comments.value = page.items;
    cursor.value = page.next_cursor ?? null;
    notFound.value = false;
    loadErr.value = false;
  } catch (err) {
    // 404/403 才是「不存在」；断网、5xx 是「没加载出来」，给重试
    if (err instanceof ApiError && (err.status === 404 || err.status === 403)) notFound.value = true;
    else loadErr.value = true;
  } finally {
    loadingMain.value = false;
  }
}

/** 翻更早的评论：一次一页，翻完按钮消失（评论按时间正序，所以「更早」其实是往下接） */
async function loadMore(): Promise<void> {
  if (!cursor.value || loadingMore.value) return;
  const uid = String(route.params.uid ?? '');
  loadingMore.value = true;
  try {
    const page = await apiGet<CommentPage>(
      `/entries/${uid}/comments?limit=20&order=desc&cursor=${encodeURIComponent(cursor.value)}`,
    );
    comments.value = [...comments.value, ...page.items];
    cursor.value = page.next_cursor ?? null;
  } catch (err) {
    toast.error(errorMessage(err, '更早的评论没加载出来，再试一次'));
  } finally {
    loadingMore.value = false;
  }
}

async function send(): Promise<void> {
  const text = draft.value.trim();
  if (!text || !entry.value || busy.value) return;
  busy.value = true;
  try {
    await apiPost(`/entries/${entry.value.uid}/comments`, { content: text });
    draft.value = '';
    await load();
  } catch (err) {
    toast.error(errorMessage(err, '评论没发出去，再试一次'));
  } finally {
    busy.value = false;
  }
}

function onDeleted(): void {
  toast.success('已移入回收站');
  void router.replace('/');
}

function goBack(): void {
  if (window.history.length > 1) router.back();
  else void router.push('/');
}

onMounted(load);
watch(
  () => route.params.uid,
  () => {
    entry.value = null;
    comments.value = [];
    cursor.value = null;
    loadingMain.value = true;
    void load();
  },
);
</script>

<template>
  <div class="page">
    <button type="button" class="back" @click="goBack">‹ 返回</button>

    <p v-if="notFound" class="card empty">这一页不存在，或者你看不到它。</p>
    <InlineError v-else-if="loadErr" @retry="load" />
    <p v-else-if="loadingMain && !entry" class="muted sub">加载中…</p>

    <template v-else-if="entry">
      <EntryCard
        :entry="entry"
        :me-uid="auth.user?.uid ?? null"
        :me-name="auth.user?.nickname"
        :me-avatar="auth.user?.avatar_attachment_uid"
        :other-name="couplePartner?.nickname"
        :other-avatar="couplePartner?.avatar_attachment_uid ?? null"
        @changed="(c) => (entry = c)"
        @deleted="onDeleted"
      />

      <section v-if="!isHelperAuthor(entry.author)" class="card comments">
        <h2 class="t">评论 {{ entry?.comment_count ? `(${entry.comment_count})` : comments.length ? `(${comments.length})` : '' }}</h2>
        <p v-if="!comments.length" class="muted empty-c">还没有评论</p>
        <div v-for="c in comments" :key="c.uid" class="comment">
          <Avatar :name="c.author.nickname" :uid="c.author.avatar_attachment_uid" :seed="c.author.username" :size="30" />
          <div class="c-body">
            <div class="c-head">
              <router-link class="c-name" :to="`/u/${c.author.username}`">{{ c.author.nickname }}</router-link>
              <span class="muted c-time">{{ formatWhen(c.created_at) }}</span>
            </div>
            <div class="c-text">{{ c.content }}</div>
          </div>
        </div>

        <button v-if="cursor" class="btn more" type="button" :disabled="loadingMore" @click="loadMore">
          {{ loadingMore ? '加载中…' : '查看更早的评论' }}
        </button>

        <form class="reply" @submit.prevent="send">
          <input v-model="draft" class="field" placeholder="写条评论…" aria-label="写条评论" />
          <button class="btn btn-primary" type="submit" :disabled="busy || !draft.trim()">发送</button>
        </form>
      </section>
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
  align-self: flex-start;
  border: 0;
  background: none;
  padding: 0;
  min-height: 44px;
  display: inline-flex;
  align-items: center;
  color: var(--color-ink-2);
  text-decoration: none;
  font-family: inherit;
  font-size: var(--fs-body-s);
  cursor: pointer;
}
.empty {
  padding: var(--sp-24);
  text-align: center;
}
.comments {
  padding: var(--sp-14);
  display: flex;
  flex-direction: column;
  gap: var(--sp-12);
}
.t {
  font-size: var(--fs-15);
  margin: 0;
}
.empty-c {
  font-size: var(--fs-13);
  margin: 0;
}
.comment {
  display: flex;
  gap: var(--sp-10);
}
.c-body {
  flex: 1;
  min-width: 0;
}
.c-head {
  display: flex;
  align-items: baseline;
  gap: var(--sp-8);
}
.c-name {
  font-weight: 600;
  font-size: var(--fs-13);
  text-decoration: none;
  color: inherit;
}
.c-time {
  font-size: var(--fs-caption);
}
.c-text {
  font-size: var(--fs-body-s);
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}
.reply {
  display: flex;
  gap: var(--sp-8);
  border-top: 1px solid var(--color-line);
  padding-top: var(--sp-12);
}
.reply .btn {
  min-width: 64px;
  white-space: nowrap;
  flex: none;
}
.more {
  align-self: flex-start;
  margin-top: var(--sp-2);
  min-height: 44px;
  color: var(--color-ink-2);
}
</style>
