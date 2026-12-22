<script setup lang="ts">
// 时间线卡片（VISUAL-UPGRADE §5 卡片类型 / SCREENS.md §2 时间轴）：按类型分化为六种变体 —— 照片卡 / 纸片卡 / 胶囊信封卡 / 纪念日卡 / 一问卡 / 小结卡。
// 页脚：点赞（弹跳）+ 评论 + 可见性徽标（自己的可点改，ta 的只在比「情侣」更广时显示）+ ⋯ 菜单（编辑 / 删除）。
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { apiBlob, apiDelete, apiPatch, apiPost } from '../api/client.js';
import type { Entry, Reaction, Visibility } from '../api/types.js';
import { formatWhen, toDate } from '../composables/time.js';
import { VIS_ICON, VIS_META, visibilityBadgeVisible, visibilityPolicy } from '../composables/visibility.js';
import { useCouple } from '../composables/couple.js';
import { errorMessage, useToast } from '../composables/toast.js';
import Avatar from './Avatar.vue';
import MediaImg from './MediaImg.vue';
import VisMenu from './VisMenu.vue';
import { isHelperAuthor } from '../composables/helper.js';

const props = defineProps<{ entry: Entry; meUid?: string | null; meName?: string; meAvatar?: string | null; otherName?: string; otherAvatar?: string | null }>();
const emit = defineEmits<{ changed: [Entry]; deleted: [string]; tag: [string] }>();

const router = useRouter();
const toast = useToast();
const { bound } = useCouple();
const editing = ref(false);
const draft = ref(props.entry.content ?? '');
const busy = ref(false);
const showStamps = ref(false);
const menuOpen = ref(false);
const rootEl = ref<HTMLElement | null>(null);
// ⋯ 菜单与印章浮层：点外面或按 Esc 收起（ACCESSIBILITY §7）
function onDocPointer(e: Event): void {
  const root = rootEl.value;
  if (root && e.target instanceof Node && root.contains(e.target)) {
    // 点在卡片内：只有点到浮层/触发按钮之外的地方才收起
    if ((e.target as HTMLElement).closest('.menu-pop, .stamp-pop, .f-btn.icon, .f-btn.tiny')) return;
  }
  menuOpen.value = false;
  showStamps.value = false;
}
function onDocKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    menuOpen.value = false;
    showStamps.value = false;
  }
}
watch([menuOpen, showStamps], ([m, st], _o, onCleanup) => {
  if (!m && !st) return;
  document.addEventListener('pointerdown', onDocPointer, true);
  document.addEventListener('keydown', onDocKey);
  onCleanup(() => {
    document.removeEventListener('pointerdown', onDocPointer, true);
    document.removeEventListener('keydown', onDocKey);
  });
});
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocPointer, true);
  document.removeEventListener('keydown', onDocKey);
});
const confirmDel = ref(false);
const likePop = ref(false);
const shake = ref(false);

// 盖章：三个，克制（D-5：标签/按钮不堆一排）
const STAMPS = ['❤️', '👏', '🌟'];
const LIKE = '❤️';

const entry = computed(() => props.entry);
const isHelper = computed(() => isHelperAuthor(props.entry.author));
const isMine = computed(() => !!props.meUid && props.entry.author.uid === props.meUid);
/** 伴侣的条目：只有比「情侣」更广的可见性才给「我」看徽标；否则徽标无意义。规则在 visibilityBadgeVisible。 */
const showVis = computed(() => visibilityBadgeVisible({ isMine: isMine.value, isHelper: isHelper.value, visibility: props.entry.visibility }));
// 谁能看到的可选项统一由 visibilityPolicy 决定：胶囊永远不能公开（含已解锁），未绑定时不能选「情侣」。
const visPolicy = computed(() =>
  visibilityPolicy({ bound: bound.value, capsule: props.entry.kind === 'capsule', requested: props.entry.visibility }),
);
const visHidden = computed<Visibility[]>(() => visPolicy.value.hidden);

/** seed 里「一起完成了一件小事」的正文占位是「完成」，与 Android 一致：过滤掉，完成时间写到下方灰字。 */
const msText = computed(() => {
  const c = (props.entry.content ?? '').trim();
  return c && c !== '完成' ? c : '';
});
/** 「小鱼 · 12月20日 完成」里的日期（不带时间，与 Android 一致） */
const msDate = computed(() => {
  const d = new Date(props.entry.occurred_at * 1000);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
});

const variant = computed<'capsule' | 'question' | 'anniv' | 'milestone' | 'photo' | 'paper'>(() => {
  const k = props.entry.kind;
  if (k === 'capsule') return 'capsule';
  if (k === 'question') return 'question';
  if (k === 'milestone') return 'anniv';
  if (k === 'wish_done') return 'milestone';
  if (!props.entry.locked && props.entry.attachments.length > 0) return 'photo';
  return 'paper';
});

const parts = computed(() => {
  const text = props.entry.content ?? '';
  return text.split(/(#[^\s#,，。！？!?;；:：]{1,30})/g).filter((s) => s.length > 0);
});

// 一问卡：优先用后端结构化 `entry.question`（新版 content 为空），旧条目回退解析 `#每日一问 问题\n\n我：A\nta：B`
const question = computed(() => {
  const sq = props.entry.question;
  if (sq && sq.answers && sq.answers.length > 0) {
    const first = sq.answers[0];
    const second = sq.answers[1];
    return {
      head: sq.text || props.entry.title || '今日一问',
      mine: first?.answer ?? '',
      theirs: second?.answer ?? '',
      firstName: first?.author?.nickname ?? props.meName ?? '我',
      firstAvatar: first?.author?.avatar_attachment_uid ?? props.meAvatar ?? null,
      secondName: second?.author?.nickname ?? props.otherName ?? 'ta',
      secondAvatar: second?.author?.avatar_attachment_uid ?? props.otherAvatar ?? null,
    };
  }
  const raw = props.entry.content ?? '';
  const lines = raw.split(/\r?\n/);
  const head = (lines[0] ?? '').replace(/^#?\s*每日一问\s*/, '').trim() || props.entry.title || '今日一问';
  const mine = lines.find((l) => /^我：/.test(l.trim()))?.trim().slice(2).trim() ?? '';
  const theirs = lines.find((l) => /^ta：/.test(l.trim()))?.trim().replace(/^ta：/, '').trim() ?? '';
  return {
    head,
    mine,
    theirs,
    firstName: props.meName || '我',
    firstAvatar: props.meAvatar || null,
    secondName: props.otherName || 'ta',
    secondAvatar: props.otherAvatar || null,
  };
});

const capsuleDays = computed(() => {
  if (!props.entry.locked_until) return 0;
  return Math.max(0, Math.ceil((props.entry.locked_until * 1000 - Date.now()) / 86400000));
});
/** 日期短格式 2026.11.21（胶囊日期行用，避免「开启」掉到第二行） */
function shortDay(sec: number): string {
  const d = toDate(sec);
  const pad2 = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${pad2(d.getMonth() + 1)}.${pad2(d.getDate())}`;
}
/** 封存日取 created_at（写信那天），开启日取 locked_until；同年省略开启日的年份 */
const capsuleDateText = computed(() => {
  const e = props.entry;
  if (!e.locked_until) return '';
  if (e.locked) return `${shortDay(e.locked_until)} 开启`;
  const c = toDate(e.created_at);
  const u = toDate(e.locked_until);
  const uTxt = u.getFullYear() === c.getFullYear() ? `${String(u.getMonth() + 1).padStart(2, '0')}.${String(u.getDate()).padStart(2, '0')}` : shortDay(e.locked_until);
  return `${shortDay(e.created_at)} 封存 · ${uTxt} 开启`;
});

const annivYears = computed(() => {
  const d = new Date(props.entry.occurred_at * 1000);
  const now = new Date();
  let y = now.getFullYear() - d.getFullYear();
  if (now.getMonth() < d.getMonth() || (now.getMonth() === d.getMonth() && now.getDate() < d.getDate())) y -= 1;
  return Math.max(1, y);
});

// 照片卡：蒙层标题取 title，没有就取正文第一行（≤24 字）
const overlayTitle = computed(() => {
  if (props.entry.title) return props.entry.title;
  const first = (props.entry.content ?? '').split(/\r?\n/)[0]?.trim() ?? '';
  if (!first) return '';
  return first.length > 24 ? first.slice(0, 24) + '…' : first;
});
const belowText = computed(() => {
  if (variant.value !== 'photo') return props.entry.content ?? '';
  if (props.entry.title) return props.entry.content ?? '';
  const lines = (props.entry.content ?? '').split(/\r?\n/);
  return lines.length > 1 ? lines.slice(1).join('\n').trim() : '';
});
const media = computed(() => props.entry.attachments.slice(0, 4));
const extraCount = computed(() => Math.max(0, props.entry.attachments.length - 4));

function isMyReaction(r: Reaction): boolean {
  if (typeof r.mine === 'boolean') return r.mine;
  const rUid = r.user?.uid ?? r.user_uid;
  return Boolean(props.meUid && rUid === props.meUid);
}

const reactionGroups = computed(() => {
  const map = new Map<string, { stamp: string; count: number; mine: boolean; users: Reaction[] }>();
  for (const r of props.entry.reactions) {
    const g = map.get(r.stamp) ?? { stamp: r.stamp, count: 0, mine: false, users: [] };
    g.count += 1;
    g.users.push(r);
    if (isMyReaction(r)) g.mine = true;
    map.set(r.stamp, g);
  }
  return [...map.values()];
});
const heart = computed(() => reactionGroups.value.find((g) => g.stamp === LIKE));
const others = computed(() => reactionGroups.value.filter((g) => g.stamp !== LIKE));

function open(): void {
  if (props.entry.locked) {
    bump();
    return;
  }
  void router.push(`/e/${props.entry.uid}`);
}
function bump(): void {
  shake.value = false;
  window.requestAnimationFrame(() => {
    shake.value = true;
    window.setTimeout(() => (shake.value = false), 480);
  });
  toast.info(capsuleDays.value > 0 ? `还没到打开的时间 · 还有 ${capsuleDays.value} 天` : '还没到打开的时间，再等等。');
}

async function react(stamp: string): Promise<void> {
  if (busy.value) return;
  if (props.entry.locked) {
    bump();
    return;
  }
  busy.value = true;
  if (stamp === LIKE) {
    likePop.value = false;
    window.requestAnimationFrame(() => {
      likePop.value = true;
      window.setTimeout(() => (likePop.value = false), 420);
    });
  }
  try {
    const existing = props.entry.reactions.find((r) => r.stamp === stamp && isMyReaction(r));
    const res = existing
      ? await apiDelete<{ reactions: Reaction[] }>(`/entries/${props.entry.uid}/reactions/${encodeURIComponent(stamp)}`)
      : await apiPost<{ reactions: Reaction[] }>(`/entries/${props.entry.uid}/reactions`, { stamp });
    emit('changed', { ...props.entry, reactions: res.reactions });
  } catch (err) {
    toast.error(errorMessage(err, '没成功，再试一次'));
  } finally {
    busy.value = false;
    showStamps.value = false;
  }
}

async function saveEdit(): Promise<void> {
  const text = draft.value.trim();
  if (!text) {
    toast.error('内容不能为空');
    return;
  }
  busy.value = true;
  try {
    const updated = await apiPatch<Entry>(`/entries/${props.entry.uid}`, { content: text });
    editing.value = false;
    emit('changed', updated);
    toast.success('已保存');
  } catch (err) {
    toast.error(errorMessage(err, '没保存上，再试一次'));
  } finally {
    busy.value = false;
  }
}

async function changeVisibility(v: Visibility): Promise<void> {
  if (v === props.entry.visibility) return;
  if (!visPolicy.value.allowed.includes(v)) return;
  if (v === 'public' && !window.confirm('改成「公开」？确认后，站里的登录用户都能看到这一页。')) return;
  const prev = props.entry.visibility;
  try {
    const updated = await apiPatch<Entry>(`/entries/${props.entry.uid}`, { visibility: v });
    emit('changed', updated);
    toast.success(`已设为「${VIS_META[v].label}」`, {
      duration: 6000,
      action: {
        label: '撤销',
        onClick: async () => {
          try {
            const reverted = await apiPatch<Entry>(`/entries/${props.entry.uid}`, { visibility: prev });
            emit('changed', reverted);
            toast.info(`已撤回为「${VIS_META[prev].label}」`);
          } catch (err) {
            toast.error(errorMessage(err, '撤销没成功，再试一次'));
          }
        },
      },
    });
  } catch (err) {
    toast.error(errorMessage(err, '没改成，再试一次'));
  }
}

// 大图：先同步开窗口（避免被拦截），再带令牌取图后指过去。
async function openFull(uid: string): Promise<void> {
  if (props.entry.locked) {
    bump();
    return;
  }
  const w = window.open('', '_blank');
  try {
    const url = URL.createObjectURL(await apiBlob(`/attachments/${uid}`));
    if (w) w.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch {
    w?.close();
    toast.error('大图没打开，稍后再试');
  }
}

async function doDelete(): Promise<void> {
  confirmDel.value = false;
  menuOpen.value = false;
  try {
    await apiDelete(`/entries/${props.entry.uid}`);
    emit('deleted', props.entry.uid);
    toast.success('已移入回收站');
  } catch (err) {
    toast.error(errorMessage(err, '没删掉，再试一次'));
  }
}
function startEdit(): void {
  menuOpen.value = false;
  draft.value = props.entry.content ?? '';
  editing.value = true;
}
</script>

<template>
  <article ref="rootEl" class="entry vcard" :class="[`v-${variant}`, { locked: entry.locked, shake, 'can-open': !entry.locked, 'can-edit': entry.viewer_can_edit }]" :aria-label="`${entry.author.nickname} 的这一页`">
    <!-- ============ 胶囊信封卡 ============ -->
    <template v-if="variant === 'capsule'">
      <div class="env" :class="{ sealed: entry.locked }" role="button" tabindex="0" :aria-label="entry.locked ? `封存的信，还有 ${capsuleDays} 天可打开` : '已开启的时空胶囊'" @click="open" @keydown.enter.prevent="open">
        <div class="env-flap" aria-hidden="true"></div>
        <div class="env-body">
          <div class="env-left">
            <span class="env-cap">时空胶囊</span>
            <p v-if="entry.locked" class="env-count serif"><span class="n">{{ capsuleDays }}</span> 天后可打开</p>
            <p v-else class="env-count serif open">已开启</p>
            <p v-if="entry.locked || entry.locked_until" class="env-date env-cap-date">{{ capsuleDateText }}</p>
            <p v-else class="env-date">写于 {{ formatWhen(entry.occurred_at) }}</p>
            <p v-if="entry.locked && entry.title" class="env-title serif">「{{ entry.title }}」</p>
            <p v-if="entry.locked" class="env-blur" aria-hidden="true">这里写着一封信，到时间才能打开。</p>
            <p v-else class="env-text serif">{{ entry.content }}</p>
          </div>
          <div class="env-seal" aria-hidden="true"><span>封</span></div>
        </div>
        <div class="env-foot">
          <Avatar :bot="isHelper" :name="entry.author.nickname" :uid="entry.author.avatar_attachment_uid" :seed="entry.author.username" :size="24" />
          <span class="env-who">{{ entry.author.nickname }}</span>
          <span class="muted">· {{ formatWhen(entry.occurred_at) }}</span>
          <span v-if="showVis" class="vis-tag" :style="{ color: VIS_META[entry.visibility].color }"><svg class="vt-ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="VIS_ICON[entry.visibility]" /></svg>{{ VIS_META[entry.visibility].short }}</span>
        </div>
      </div>
    </template>

    <!-- ============ 纪念日卡 ============ -->
    <template v-else-if="variant === 'anniv'">
      <div class="anniv paper-grain">
        <span class="anniv-ring" aria-hidden="true"></span>
        <div class="anniv-num serif"><span class="n">{{ entry.title ? annivYears : annivYears }}</span><small>周年</small></div>
        <p class="anniv-name serif">{{ entry.title || '纪念日' }}</p>
        <p v-if="entry.content" class="anniv-text">{{ entry.content }}</p>
        <p class="anniv-date">{{ new Date(entry.occurred_at * 1000).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' }) }}</p>
      </div>
    </template>

    <!-- ============ 小结 / 完成卡 ============ -->
    <template v-else-if="variant === 'milestone'">
      <div class="ms">
        <span class="ms-seal" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg></span>
        <div class="ms-main">
          <p class="ms-cap">一起完成了一件小事</p>
          <p class="ms-title serif">{{ entry.title || '一件小事' }}</p>
          <!-- seed 占位正文「完成」不显示（与 Android 一致），完成时间挪到下方灰字 -->
          <p v-if="msText" class="ms-text">{{ msText }}</p>
        </div>
      </div>
      <div class="ms-meta">
        <Avatar :bot="isHelper" :name="entry.author.nickname" :uid="entry.author.avatar_attachment_uid" :seed="entry.author.username" :size="22" />
        <span>{{ entry.author.nickname }}</span>
        <span v-if="msText" class="muted">· {{ formatWhen(entry.occurred_at) }}</span>
        <span v-else class="muted">· {{ msDate }} 完成</span>
      </div>
    </template>

    <!-- ============ 一问卡 ============ -->
    <template v-else-if="variant === 'question'">
      <header class="q-head">
        <span class="q-cap">今日一问</span>
        <span class="muted">{{ formatWhen(entry.occurred_at) }}</span>
        <span v-if="showVis" class="vis-tag" :style="{ color: VIS_META[entry.visibility].color }"><svg class="vt-ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="VIS_ICON[entry.visibility]" /></svg>{{ VIS_META[entry.visibility].short }}</span>
      </header>
      <p class="q-title serif" :class="{ blurred: entry.locked }">{{ question.head }}</p>
      <div class="q-halves" :class="{ blurred: entry.locked }">
        <div class="q-half a">
          <span class="q-who"><Avatar v-if="question.firstName" :name="question.firstName" :uid="question.firstAvatar || undefined" :size="22" />{{ question.firstName }}</span>
          <p class="serif">{{ question.mine || '……' }}</p>
        </div>
        <div class="q-half b">
          <span class="q-who"><Avatar v-if="question.secondName" :name="question.secondName" :uid="question.secondAvatar || undefined" :size="22" />{{ question.secondName }}</span>
          <p class="serif">{{ question.theirs || '……' }}</p>
        </div>
      </div>
      <div v-if="entry.locked" class="q-lock">双方都答完就能看到彼此的回答。点一下看看 → <button type="button" class="link" @click="open">揭晓</button></div>
    </template>

    <!-- ============ 照片卡 ============ -->
    <template v-else-if="variant === 'photo'">
      <div class="ph" :data-n="media.length">
        <a
          v-for="(a, i) in media"
          :key="a.uid"
          href="#"
          class="ph-cell"
          :class="`c${i}`"
          :aria-label="`查看大图：${a.filename}${i === 3 && extraCount ? `，还有 ${extraCount} 张` : ''}`"
          @click.stop.prevent="openFull(a.uid)"
        >
          <MediaImg :uid="a.uid" :alt="a.filename" :delay="i * 60" />
          <span v-if="i === 3 && extraCount" class="ph-more">+{{ extraCount }}</span>
        </a>
        <div class="ph-top">
          <Avatar :bot="isHelper" :name="entry.author.nickname" :uid="entry.author.avatar_attachment_uid" :seed="entry.author.username" :size="28" />
          <span class="ph-name">{{ entry.author.nickname }}</span>
          <span class="ph-time">{{ formatWhen(entry.occurred_at) }}</span>
          <span v-if="entry.pinned" class="ph-pin">置顶</span>
          <span v-if="showVis && entry.visibility !== 'couple'" class="ph-vis">{{ VIS_META[entry.visibility].short }}</span>
        </div>
        <div v-if="overlayTitle" class="ph-shade" aria-hidden="true"></div>
        <p v-if="overlayTitle" class="ph-title serif" @click="open">{{ overlayTitle }}</p>
      </div>
      <p v-if="belowText" class="ph-body serif" @click="open">{{ belowText }}</p>
    </template>

    <!-- ============ 纸片卡（默认） ============ -->
    <template v-else>
      <div class="paper paper-grain">
        <span class="tape" :class="isMine ? 'a' : 'b'" aria-hidden="true"></span>
        <header class="pp-head">
          <router-link :to="`/u/${entry.author.username}`" class="who" @click.stop>
            <Avatar :bot="isHelper" :name="entry.author.nickname" :uid="entry.author.avatar_attachment_uid" :seed="entry.author.username" :size="30" />
            <span class="name">{{ entry.author.nickname }}</span>
          </router-link>
          <span class="muted time">{{ formatWhen(entry.occurred_at) }}</span>
          <span v-if="entry.pinned" class="pin">置顶</span>
        </header>
        <p v-if="entry.title" class="pp-title serif" @click="open">{{ entry.title }}</p>
        <div v-if="!editing" class="pp-body serif" @click="open">
          <template v-for="(p, i) in parts" :key="i">
            <button v-if="p.startsWith('#')" class="tag" type="button" @click.stop="emit('tag', p.slice(1))">{{ p }}</button>
            <template v-else>{{ p }}</template>
          </template>
        </div>
        <div v-if="entry.location?.name" class="pp-place">· {{ entry.location.name }}</div>
      </div>
    </template>

    <!-- 编辑态（任意变体共用） -->
    <div v-if="editing" class="edit">
      <textarea v-model="draft" class="field edit-ta serif" rows="4" aria-label="编辑内容"></textarea>
      <div class="edit-row">
        <button class="btn btn-primary" type="button" :disabled="busy" @click="saveEdit">保存</button>
        <button class="btn btn-ghost" type="button" @click="editing = false">取消</button>
      </div>
    </div>

    <!-- 删除确认（行内，不弹系统框） -->
    <div v-if="confirmDel" class="confirm" role="alertdialog" aria-label="确认删除">
      <span>删除这一页？<template v-if="entry.comment_count > 0">这条下的 {{ entry.comment_count }} 条评论（含 ta 的）也会一起删除。</template>可在「我 → 回收站」恢复。</span>
      <span class="spacer"></span>
      <button type="button" class="link" @click="confirmDel = false">取消</button>
      <button type="button" class="link danger" @click="doDelete">删除</button>
    </div>

    <!-- ============ 页脚：点赞 · 评论 · 可见性 · ⋯ ============ -->
    <footer class="foot">
      <button type="button" class="f-btn like" :class="{ mine: heart?.mine, pop: likePop }" :aria-label="heart ? `喜欢 ${heart.count}` : '喜欢'" :aria-pressed="!!heart?.mine" @click="react(LIKE)">
        <svg width="19" height="19" viewBox="0 0 24 24" :fill="heart?.mine ? 'currentColor' : 'none'" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z" /></svg>
        <span>{{ heart ? heart.count : '喜欢' }}</span>
      </button>
      <button v-if="!isHelper" type="button" class="f-btn" :aria-label="`评论 ${entry.comment_count}`" @click="open">
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-4.5 3.5V16H7.5A2.5 2.5 0 0 1 5 13.5z" /></svg>
        <span>{{ entry.comment_count > 0 ? entry.comment_count : '评论' }}</span>
      </button>
      <span v-for="g in others" :key="g.stamp" class="f-chip" :class="{ mine: g.mine }" role="button" tabindex="0" @click="react(g.stamp)" @keydown.enter="react(g.stamp)">{{ g.stamp }} {{ g.count }}</span>
      <button type="button" class="f-btn tiny" aria-label="更多印章" @click="showStamps = !showStamps">＋</button>
      <span class="spacer"></span>
      <div class="foot-right">
      <span v-if="isHelper" class="helper-tag">小助手</span>
      <template v-else-if="entry.viewer_can_edit">
        <VisMenu v-if="showVis" :model-value="entry.visibility" :hidden="visHidden" compact @update:model-value="changeVisibility" />
        <button type="button" class="f-btn icon" :aria-label="menuOpen ? '收起菜单' : '更多操作'" :aria-expanded="menuOpen" @click="menuOpen = !menuOpen">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
        </button>
      </template>
      <span v-else-if="showVis" class="vis-tag" :style="{ color: VIS_META[entry.visibility].color }">
        <svg class="vt-ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="VIS_ICON[entry.visibility]" /></svg>{{ VIS_META[entry.visibility].short }}
      </span>
      </div>
    </footer>

    <!-- 印章浮层 -->
    <div v-if="showStamps" class="stamp-pop" role="menu" aria-label="选一个印章">
      <button v-for="s in STAMPS" :key="s" type="button" role="menuitem" class="stamp-opt" @click="react(s)">{{ s }}</button>
    </div>

    <!-- ⋯ 菜单 -->
    <div v-if="menuOpen && entry.viewer_can_edit" class="menu-pop" role="menu" aria-label="这一页的操作">
      <button type="button" role="menuitem" class="menu-item" @click="startEdit">编辑</button>
      <button type="button" role="menuitem" class="menu-item danger" @click="menuOpen = false; confirmDel = true">删除</button>
    </div>

    <!-- 发布落入的「已存」金章 -->
    <span class="saved-stamp" aria-hidden="true">已存</span>
  </article>
</template>

<style scoped>
.entry {
  position: relative;
  border-radius: var(--r-card);
  background: var(--color-card);
  box-shadow: var(--sh-card);
  border: 0;
  padding: 0;
  overflow: visible;
  transition: box-shadow 200ms var(--e-out), transform 200ms var(--e-out);
}
.entry:hover {
  box-shadow: var(--sh-hover);
}
.entry.shake {
  animation: shake 460ms var(--e-out);
}
@keyframes shake {
  0%, 100% { transform: translateX(0) rotate(0); }
  20% { transform: translateX(-4px) rotate(-0.6deg); }
  45% { transform: translateX(4px) rotate(0.6deg); }
  70% { transform: translateX(-2px) rotate(-0.3deg); }
}
.saved-stamp {
  position: absolute;
  right: 18px;
  top: 14px;
  width: 58px;
  height: 58px;
  border-radius: 50%;
  border: 2.5px solid var(--color-gold);
  color: var(--color-gold-ink);
  display: grid;
  place-items: center;
  font-family: var(--font-serif);
  font-size: var(--fs-title-3);
  font-weight: 700;
  letter-spacing: 1px;
  background: color-mix(in srgb, var(--color-card) 82%, transparent);
  transform: rotate(-12deg) scale(0.4);
  opacity: 0;
  pointer-events: none;
  z-index: 5;
}
.just-stamped .saved-stamp {
  animation: stampIn 1500ms var(--e-out) both;
}
@keyframes stampIn {
  0% { opacity: 0; transform: rotate(-12deg) scale(1.9); }
  18% { opacity: 1; transform: rotate(-12deg) scale(0.92); }
  30% { transform: rotate(-12deg) scale(1); }
  82% { opacity: 1; transform: rotate(-12deg) scale(1); }
  100% { opacity: 0; transform: rotate(-12deg) scale(1) translateY(-4px); }
}
.muted { color: var(--color-ink-2); font-size: var(--fs-13); }
.spacer { flex: 1; }

/* ---------- 纸片卡 ---------- */
.paper {
  position: relative;
  padding: var(--sp-22) var(--sp-20) var(--sp-12);
  border-radius: var(--r-card) var(--r-card) 0 0;
}
.tape {
  position: absolute;
  top: -9px;
  left: 26px;
  width: 64px;
  height: 18px;
  border-radius: 2px;
  transform: rotate(-5deg);
  opacity: 0.85;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}
.tape.a { background: var(--color-a-soft); }
.tape.b { background: var(--color-b-soft); }
.pp-head { display: flex; align-items: center; gap: var(--sp-8); margin-bottom: var(--sp-10); }
.who { display: flex; align-items: center; gap: var(--sp-8); text-decoration: none; color: inherit; min-height: 44px; }
.name { font-weight: 600; font-size: var(--fs-body-s); }
.pin { font-size: var(--fs-13); color: var(--color-gold-ink); border: 1px solid color-mix(in srgb, var(--color-gold) 55%, transparent); border-radius: 999px; padding: var(--sp-2) var(--sp-8); }
.pp-title { margin: 0 0 var(--sp-6); font-size: var(--fs-18); font-weight: 700; cursor: pointer; }
.pp-body { font-size: var(--fs-title-2); line-height: 1.85; white-space: pre-wrap; word-break: break-word; cursor: pointer; color: var(--color-ink); }
.pp-body::first-line { font-size: var(--fs-22); }
.pp-place { margin-top: var(--sp-8); font-size: var(--fs-13); color: var(--color-ink-2); }
.tag { color: var(--color-a-ink); background: none; border: 0; padding: 0; font: inherit; cursor: pointer; }

/* ---------- 照片卡 ---------- */
.ph { position: relative; border-radius: var(--r-card) var(--r-card) 0 0; overflow: hidden; background: var(--color-sunken); }
.ph[data-n='1'] { aspect-ratio: 4 / 3; display: grid; grid-template-columns: 1fr; grid-template-rows: 1fr; }
.ph[data-n='2'] { aspect-ratio: 3 / 2; display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: 1fr; gap: var(--sp-2); }
.ph[data-n='3'] { aspect-ratio: 4 / 3; display: grid; grid-template-columns: 3fr 2fr; grid-template-rows: 1fr 1fr; gap: var(--sp-2); }
.ph[data-n='3'] .c0 { grid-row: 1 / 3; }
.ph[data-n='4'] { aspect-ratio: 1 / 1; display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: 1fr 1fr; gap: var(--sp-2); }
.ph-cell { position: relative; display: block; width: 100%; height: 100%; min-height: 0; overflow: hidden; cursor: zoom-in; }
.ph-cell :deep(.media-box), .ph-cell :deep(img) { width: 100%; height: 100%; object-fit: cover; display: block; }
.ph-more { position: absolute; inset: 0; display: grid; place-items: center; background: rgba(0, 0, 0, 0.42); color: #fff; font-size: var(--fs-28); font-family: var(--font-serif); }
.ph-top { position: absolute; top: 0; left: 0; right: 0; display: flex; align-items: center; gap: var(--sp-8); padding: var(--sp-12) var(--sp-14) var(--sp-22); background: linear-gradient(180deg, rgba(0, 0, 0, 0.5) 0%, rgba(0, 0, 0, 0) 100%); color: #fff; text-shadow: 0 1px 6px rgba(0, 0, 0, 0.45); z-index: 2; pointer-events: none; }
.ph-name { font-weight: 600; font-size: var(--fs-13); }
.ph-time { font-size: var(--fs-13); opacity: 0.9; }
.ph-pin, .ph-vis { font-size: var(--fs-13); padding: var(--sp-2) var(--sp-8); border-radius: 999px; background: rgba(0, 0, 0, 0.32); }
.ph-shade { position: absolute; left: 0; right: 0; bottom: 0; height: 18%; background: linear-gradient(180deg, rgba(0, 0, 0, 0) 0%, rgba(0, 0, 0, 0.55) 100%); pointer-events: none; z-index: 1; }
.ph[data-n='1'] .ph-shade, .ph[data-n='2'] .ph-shade, .ph[data-n='3'] .ph-shade, .ph[data-n='4'] .ph-shade { height: 28%; }
.ph-title { position: absolute; left: 16px; right: 16px; bottom: 12px; margin: 0; color: #fff; font-size: var(--fs-22); font-weight: 700; line-height: 1.35; text-shadow: 0 1px 8px rgba(0, 0, 0, 0.5); z-index: 2; cursor: pointer; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.ph-acts { position: absolute; right: 10px; top: 50%; z-index: 3; }
.ph-btn { display: inline-flex; align-items: center; gap: var(--sp-4); min-height: 44px; padding: 0 var(--sp-10); border: 0; border-radius: 999px; background: rgba(0, 0, 0, 0.36); color: #fff; font-size: var(--fs-13); cursor: pointer; }
.ph-btn.mine { color: #ffb59c; }
.ph-body { margin: 0; padding: var(--sp-12) var(--sp-18) var(--sp-6); font-size: var(--fs-title-3); line-height: 1.75; white-space: pre-wrap; cursor: pointer; }

/* ---------- 胶囊信封卡 ---------- */
.env { position: relative; border-radius: var(--r-card) var(--r-card) 0 0; overflow: hidden; background: linear-gradient(160deg, color-mix(in srgb, var(--color-gold-soft) 80%, var(--color-card)) 0%, var(--color-card) 70%); padding: var(--sp-20) var(--sp-18) var(--sp-10); cursor: pointer; }
.env-flap { position: absolute; top: 0; left: 0; right: 0; height: 46px; background: linear-gradient(180deg, color-mix(in srgb, var(--color-gold) 26%, transparent), transparent); clip-path: polygon(0 0, 100% 0, 50% 100%); pointer-events: none; }
.env-body { display: flex; align-items: flex-start; gap: var(--sp-12); position: relative; }
.env-left { flex: 1; min-width: 0; }
.env-cap { font-size: var(--fs-13); letter-spacing: 2px; color: var(--color-gold-ink); font-weight: 600; }
.env-count { margin: var(--sp-4) 0 0; font-size: var(--fs-28); font-weight: 700; color: var(--color-gold-ink); line-height: 1.2; }
.env-count .n { font-size: var(--fs-44); }
.env-count.open { font-size: var(--fs-22); }
.env-date { margin: var(--sp-2) 0 0; font-size: var(--fs-13); color: var(--color-ink-2); }
.env-cap-date { white-space: nowrap; }
.env-title { margin: var(--sp-10) 0 0; font-size: var(--fs-title-3); font-weight: 700; }
.env-text { margin: var(--sp-10) 0 0; font-size: var(--fs-18); line-height: 1.8; white-space: pre-wrap; }
.env-blur { margin: var(--sp-8) 0 0; font-size: var(--fs-15); line-height: 1.7; filter: blur(5px); opacity: 0.55; user-select: none; max-height: 52px; overflow: hidden; }
.env-seal { flex: none; width: 58px; height: 58px; border-radius: 50%; display: grid; place-items: center; color: var(--color-gold-ink); border: 2px solid var(--color-gold); background: radial-gradient(circle at 35% 30%, color-mix(in srgb, var(--color-gold) 30%, var(--color-card)), var(--color-card) 70%); font-family: var(--font-serif); font-size: var(--fs-22); font-weight: 700; box-shadow: var(--sh-1); transform: rotate(-8deg); }
.sealed .env-seal { animation: sealBreath 3.2s ease-in-out infinite; }
@keyframes sealBreath { 50% { transform: rotate(-8deg) scale(1.05); } }
.env-foot { display: flex; align-items: center; gap: var(--sp-6); padding: var(--sp-10) var(--sp-2) 0; font-size: var(--fs-13); }
.env-who { font-weight: 600; font-size: var(--fs-13); }
.helper-tag { font-size: var(--fs-13); color: var(--color-ink-2); border: 1px solid var(--color-line); border-radius: 999px; padding: var(--sp-2) var(--sp-10); }
.vis-tag { display: inline-flex; align-items: center; gap: var(--sp-4); font-size: var(--fs-caption); white-space: nowrap; }
.vt-ic { flex: none; }
.dot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; }

/* ---------- 纪念日卡 ---------- */
.anniv { position: relative; padding: var(--sp-26) var(--sp-20) var(--sp-22); border-radius: var(--r-card) var(--r-card) 0 0; overflow: hidden; background: linear-gradient(150deg, color-mix(in srgb, var(--color-gold-soft) 90%, var(--color-card)) 0%, var(--color-card) 65%, color-mix(in srgb, var(--color-a-soft) 55%, var(--color-card)) 100%); text-align: center; }
.anniv-ring { position: absolute; right: -26px; top: -26px; width: 110px; height: 110px; border-radius: 50%; border: 2px dashed color-mix(in srgb, var(--color-gold) 45%, transparent); opacity: 0.7; }
.anniv-num { color: var(--color-gold-ink); font-weight: 700; line-height: 1; display: inline-flex; align-items: baseline; gap: var(--sp-4); }
.anniv-num .n { font-size: var(--fs-64); }
.anniv-num small { font-size: var(--fs-18); letter-spacing: 2px; }
.anniv-name { margin: var(--sp-8) 0 0; font-size: var(--fs-title-2); font-weight: 700; }
.anniv-text { margin: var(--sp-6) 0 0; font-size: var(--fs-body-s); color: var(--color-ink-2); line-height: 1.7; }
.anniv-date { margin: var(--sp-10) 0 0; font-size: var(--fs-13); color: var(--color-gold-ink); letter-spacing: 0.5px; }

/* ---------- 小结卡 ---------- */
.ms { display: flex; align-items: center; gap: var(--sp-14); padding: var(--sp-18) var(--sp-18) var(--sp-6); }
.ms-seal { flex: none; width: 44px; height: 44px; border-radius: 50%; display: grid; place-items: center; color: var(--color-gold-ink); border: 2px solid var(--color-gold); background: var(--color-gold-soft); transform: rotate(-6deg); }
.ms-main { min-width: 0; }
.ms-cap { margin: 0; font-size: var(--fs-13); color: var(--color-gold-ink); letter-spacing: 1px; }
.ms-title { margin: var(--sp-2) 0 0; font-size: var(--fs-18); font-weight: 700; }
.ms-text { margin: var(--sp-4) 0 0; font-size: var(--fs-body-s); color: var(--color-ink-2); line-height: 1.7; }
.ms-meta { display: flex; align-items: center; gap: var(--sp-6); padding: var(--sp-6) var(--sp-18) var(--sp-8); font-size: var(--fs-13); }

/* ---------- 一问卡 ---------- */
.q-head { display: flex; align-items: center; gap: var(--sp-8); padding: var(--sp-16) var(--sp-18) 0; }
.q-cap { font-size: var(--fs-13); letter-spacing: 1.5px; font-weight: 700; color: var(--color-gold-ink); padding: var(--sp-2) var(--sp-8); border-radius: 999px; background: var(--color-gold-soft); }
.q-title { margin: var(--sp-10) 0 0; padding: 0 var(--sp-18); font-size: var(--fs-title-2); font-weight: 700; line-height: 1.5; }
.q-halves { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-8); padding: var(--sp-12) var(--sp-14) var(--sp-4); }
.q-half { position: relative; padding: var(--sp-14) var(--sp-12) var(--sp-10); border-radius: var(--r-in); font-size: var(--fs-15); line-height: 1.7; min-height: 76px; }
.q-half p { margin: 0; white-space: pre-wrap; word-break: break-word; }
.q-half.a { background: var(--color-a-soft); }
.q-half.b { background: var(--color-b-soft); }
.q-who { display: inline-flex; align-items: center; gap: var(--sp-4); position: absolute; top: -12px; left: 12px; font-size: var(--fs-13); font-weight: 700; padding: var(--sp-2) var(--sp-8) var(--sp-2) var(--sp-2); border-radius: 999px; color: var(--color-on-primary); }
.q-half.a .q-who { background: var(--color-a-ink); }
.q-half.b .q-who { background: var(--color-b); }
.q-lock { padding: var(--sp-8) var(--sp-18) var(--sp-12); font-size: var(--fs-13); color: var(--color-ink-2); }
.blurred { filter: blur(6px); user-select: none; }

/* ---------- 编辑 / 确认 ---------- */
.edit { padding: var(--sp-10) var(--sp-18) var(--sp-6); }
.edit-ta { width: 100%; box-sizing: border-box; font-size: var(--fs-18); line-height: 1.8; }
.edit-row { display: flex; gap: var(--sp-8); margin-top: var(--sp-8); }
.confirm { display: flex; align-items: center; gap: var(--sp-6); flex-wrap: wrap; margin: var(--sp-4) var(--sp-14); padding: var(--sp-8) var(--sp-12); border-radius: var(--r-in); background: var(--color-danger-soft, color-mix(in srgb, var(--color-danger) 10%, transparent)); font-size: var(--fs-13); }
.confirm .link { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; min-width: 44px; padding: 0 var(--sp-10); margin: 0; border: 0; border-radius: 10px; background: none; font: inherit; font-size: var(--fs-13); font-weight: 600; color: var(--color-ink); cursor: pointer; }
.confirm .link.danger { color: var(--color-danger); }
.confirm .link:hover { background: color-mix(in srgb, var(--color-ink) 6%, transparent); }
.confirm .link.danger:hover { background: color-mix(in srgb, var(--color-danger) 12%, transparent); }

/* ---------- 页脚 ---------- */
.foot { display: flex; align-items: center; gap: var(--sp-4); padding: var(--sp-4) var(--sp-10) var(--sp-8) var(--sp-12); min-height: 52px; flex-wrap: wrap; row-gap: var(--sp-2); }
.foot .spacer { flex: 1 1 auto; min-width: 0; }
.foot-right { display: flex; align-items: center; gap: var(--sp-4); margin-left: auto; flex: none; }
.f-btn { display: inline-flex; align-items: center; gap: var(--sp-6); min-height: 44px; min-width: 44px; padding: 0 var(--sp-10); white-space: nowrap; flex: none; border: 0; border-radius: 999px; background: none; color: var(--color-ink-2); font-size: var(--fs-13); font-family: inherit; cursor: pointer; justify-content: center; transition: background-color 160ms var(--e-out), color 160ms var(--e-out); }
.f-btn:hover { background: color-mix(in srgb, var(--color-ink) 6%, transparent); color: var(--color-ink); }
.f-btn.like.mine { color: var(--color-a-ink); font-weight: 600; }
.f-btn.pop svg { animation: likePop 380ms var(--e-spring); }
@keyframes likePop { 0% { transform: scale(1); } 35% { transform: scale(1.38) rotate(-8deg); } 70% { transform: scale(0.92); } 100% { transform: scale(1); } }
.f-btn.tiny { min-width: 44px; padding: 0; font-size: var(--fs-body); }
.f-btn.icon { padding: 0; width: 44px; }
.f-chip { display: inline-flex; align-items: center; min-height: 44px; padding: 0 var(--sp-10); border-radius: 999px; background: var(--color-sunken); font-size: var(--fs-13); cursor: pointer; }
.f-chip.mine { background: var(--color-a-soft); color: var(--color-a-ink); }
.stamp-pop { display: flex; gap: var(--sp-4); flex-wrap: wrap; padding: var(--sp-6) var(--sp-12) var(--sp-10); }
.stamp-opt { width: 44px; height: 44px; border: 0; border-radius: 999px; background: none; font-size: var(--fs-22); cursor: pointer; transition: transform 160ms var(--e-spring), background-color 160ms; }
.stamp-opt:hover { transform: scale(1.18); background: var(--color-sunken); }
.menu-pop { position: absolute; right: 12px; bottom: 56px; z-index: 20; min-width: 132px; padding: var(--sp-6); border-radius: var(--r-in); background: var(--color-card); box-shadow: var(--sh-pop); animation: menuIn 160ms var(--e-out) both; }
@keyframes menuIn { from { opacity: 0; transform: translateY(6px) scale(0.96); } }
.menu-item { display: flex; align-items: center; width: 100%; min-height: 44px; padding: 0 var(--sp-12); border: 0; border-radius: 10px; background: none; color: var(--color-ink); font-size: var(--fs-body-s); font-family: inherit; text-align: left; cursor: pointer; }
.menu-item:hover { background: var(--color-sunken); }
.menu-item.danger { color: var(--color-danger); }

@media (prefers-reduced-motion: reduce) {
  .entry.shake, .sealed .env-seal, .f-btn.pop svg, .just-stamped .saved-stamp, .menu-pop { animation: none; }
  .just-stamped .saved-stamp { opacity: 1; transform: rotate(-12deg) scale(1); }
}
</style>
