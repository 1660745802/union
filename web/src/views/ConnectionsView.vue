<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { apiDelete, apiGet, apiPatch, apiPost } from '../api/client.js';
import type { CoupleState, UserBrief } from '../api/types.js';
import { errorMessage, useToast } from '../composables/toast.js';
import { formatDayKeyWd } from '../composables/time.js';
import { applyCoupleState } from '../composables/couple.js';
import { useRelationship } from '../composables/relationship.js';
import Avatar from '../components/Avatar.vue';
import InlineError from '../components/InlineError.vue';
import bindStep1 from '../assets/art/bind-step1.webp';
import bindStep2 from '../assets/art/bind-step2.webp';
import bindStep3 from '../assets/art/bind-step3.webp';
const stepArt = computed(() => (step.value === 1 ? bindStep1 : step.value === 2 ? bindStep2 : bindStep3));

const toast = useToast();
const route = useRoute();
const router = useRouter();
const startDate = ref('');
// 单人模式只有一份实现（关系模块）；这里只管跳回首页
const { setSolo, refreshToday } = useRelationship();
// 三步引导：?guide=1 进入；步骤由真实状态推出，不另存进度。
const guide = computed(() => route.query.guide === '1');
const step = computed(() => (couple.value?.status === 'active' ? 3 : couple.value?.status === 'pending' ? 2 : 1));
function solo(): void {
  setSolo(true);
  void router.push('/');
}
function goHome(): void {
  void router.push('/');
}
const loadErr = ref(false);
const loadedOnce = ref(false);
const askUnbind = ref(false);
const couple = ref<CoupleState | null>(null);
const dayNumber = ref<number | null>(null);
const blocks = ref<{ user: UserBrief; created_at: number }[]>([]);
const q = ref('');
const results = ref<UserBrief[]>([]);
const busy = ref(false);
const editingDate = ref(false);
const editStartDate = ref('');
let searchSeq = 0;
let searchTimer: number | null = null;

async function load(): Promise<void> {
  try {
    const [c, b, t] = await Promise.all([apiGet<CoupleState>('/couple'), apiGet<{ user: UserBrief; created_at: number }[]>('/blocks'), apiGet<{ day_number: number }>('/together').catch(() => null)]);
    couple.value = c;
    editStartDate.value = c.couple?.start_date ?? '';
    // 这一页自己发绑定/解绑请求，把最新结果同步给共享的 couple 状态，
    // 否则回到首页/仪式页还读到旧值。
    applyCoupleState(c);
    dayNumber.value = t?.day_number ?? null;
    blocks.value = b;
    loadErr.value = false;
    loadedOnce.value = true;
  } catch {
    // 取失败 ≠ 未绑定：已有数据就保留，没有就显示行内重试
    loadErr.value = true;
  }
}

function search(): void {
  if (searchTimer) window.clearTimeout(searchTimer);
  const term = q.value.trim();
  if (!term) {
    searchSeq++;
    results.value = [];
    return;
  }
  searchTimer = window.setTimeout(async () => {
    const seq = ++searchSeq;
    const list = await apiGet<UserBrief[]>('/users/search', { q: term }).catch(() => []);
    if (seq === searchSeq) results.value = list;
  }, 250);
}

async function saveStartDate(): Promise<void> {
  const d = editStartDate.value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) {
    toast.error('请选择正确的在一起日期');
    return;
  }
  await act(() => apiPatch('/couple/start-date', { start_date: d }), '已更新在一起日期');
  editingDate.value = false;
}

onBeforeUnmount(() => {
  if (searchTimer) window.clearTimeout(searchTimer);
});

async function act(fn: () => Promise<unknown>, ok: string): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  try {
    await fn();
    await load();
    // 绑定/解绑后同步共享的 /today，回首页时状态与英雄区数据显示一致
    void refreshToday();
    toast.success(ok);
  } catch (err) {
    toast.error(errorMessage(err, '没成功，再试一次'));
  } finally {
    busy.value = false;
  }
}

const requestCouple = (username: string) => act(() => apiPost('/couple/requests', { username }), '绑定请求已发出');
const acceptCouple = (uid: string) => act(() => apiPost(`/couple/requests/${uid}/accept`, {}), '已绑定');
const declineCouple = (uid: string) => act(() => apiPost(`/couple/requests/${uid}/decline`, {}), '已拒绝');
const withdrawRequest = (uid: string) => act(() => apiPost(`/couple/requests/${uid}/decline`, {}), '已撤回请求');
const requestUnbind = (uid: string) =>
  act(() => apiPost(`/couple/${uid}/unbind-request`, {}), '已请求解绑').then(() => {
    askUnbind.value = false;
  });
const confirmUnbind = (uid: string) => act(() => apiPost(`/couple/${uid}/unbind-confirm`, {}), '已解绑');
const withdrawUnbind = (uid: string) => act(() => apiPost(`/couple/${uid}/unbind-withdraw`, {}), '已撤回解绑请求');
const block = (uid: string) => act(() => apiPost('/blocks', { uid }), '已屏蔽');
const unblock = (uid: string) => act(() => apiDelete(`/blocks/${uid}`), '已取消屏蔽');

onMounted(load);
</script>

<template>
  <div class="page">
    <h1 class="h">关系</h1>
    <InlineError v-if="loadErr && !loadedOnce" @retry="load" />
    <template v-else>
    <section v-if="guide && couple" class="card section guide-card" aria-label="绑定引导">
      <img :src="stepArt" class="guide-art" alt="" aria-hidden="true" />
      <ol class="steps">
        <li :class="{ on: step === 1, done: step > 1 }">1 找到 ta</li>
        <li :class="{ on: step === 2, done: step > 2 }">2 等 ta 确认</li>
        <li :class="{ on: step === 3 }">3 在一起的日子</li>
      </ol>
      <template v-if="step === 1">
        <p class="muted sub">在下面搜 ta 的名字，发出请求就行。不着急，先自己用也可以。</p>
        <div class="row"><button class="btn" type="button" @click="solo">先自己用，以后再绑</button></div>
      </template>
      <template v-else-if="step === 2">
        <p class="muted sub">
          {{ couple.couple?.requested_by_me ? '请求已发给 ta。ta 接受前，你可以先正常记录，都只有你能看到。' : 'ta 想和你绑定。你可以现在接受，也可以先看看。' }}
        </p>
        <label v-if="couple.couple && !couple.couple.requested_by_me" class="muted sub">
          在一起的第一天（可不填）
          <input v-model="startDate" class="field" type="date" />
        </label>
        <div class="row">
          <button v-if="couple.couple && !couple.couple.requested_by_me" class="btn btn-primary" type="button" @click="act(() => apiPost(`/couple/requests/${couple!.couple!.uid}/accept`, startDate ? { start_date: startDate } : {}), '已绑定')">接受绑定</button>
          <button class="btn" type="button" @click="goHome">先回首页</button>
        </div>
      </template>
      <template v-else>
        <p class="sub">绑定好了。「今天」页会开始数你们在一起的日子。</p>
        <div class="row">
          <router-link class="btn btn-primary" to="/rituals">加一个纪念日</router-link>
          <router-link class="btn" to="/">回到今天</router-link>
        </div>
      </template>
    </section>

    <section class="card section">
      <h2 class="t">情侣</h2>

      <template v-if="couple?.status === 'active' && couple.couple">
        <div class="person">
          <Avatar :name="couple.couple.partner.nickname" :uid="couple.couple.partner.avatar_attachment_uid" :size="42" />
          <div>
            <div class="name">{{ couple.couple.partner.nickname }}</div>
            <div class="muted sub">
              {{ couple.couple.start_date ? `在一起第 ${dayNumber ?? '—'} 天 · 从 ${formatDayKeyWd(couple.couple.start_date)} 起` : '已绑定' }}
            </div>
          </div>
          <span class="spacer" />
          <router-link class="btn" :to="`/u/${couple.couple.partner.username}`">主页</router-link>
        </div>
        <p v-if="couple.couple.unbind_requested_at" class="muted sub">
          {{ couple.couple.unbind_requested_by_me ? '你已请求解绑，等待对方确认' : '对方请求了解绑' }}
        </p>
        <div class="row">
          <template v-if="couple.couple.unbind_requested_at">
            <button v-if="!couple.couple.unbind_requested_by_me" class="btn btn-danger" type="button" @click="confirmUnbind(couple.couple.uid)">确认解绑</button>
            <button class="btn" type="button" @click="withdrawUnbind(couple.couple.uid)">{{ couple.couple.unbind_requested_by_me ? '撤回请求' : '拒绝解绑' }}</button>
          </template>
          <template v-else>
            <button v-if="!editingDate" class="btn" type="button" @click="editingDate = true">修改在一起日期</button>
            <button v-if="!askUnbind" class="btn btn-danger" type="button" @click="askUnbind = true">解除绑定</button>
          </template>
        </div>
        <form v-if="editingDate" class="row" @submit.prevent="saveStartDate">
          <input v-model="editStartDate" class="field" type="date" aria-label="在一起日期" required />
          <button class="btn btn-primary" type="submit" :disabled="busy">保存</button>
          <button class="btn btn-ghost" type="button" @click="editingDate = false">取消</button>
        </form>
        <div v-if="askUnbind && !couple.couple.unbind_requested_at" class="confirm-box" role="alertdialog" aria-label="确认解除绑定">
          <p class="sub">解除绑定要等 ta 确认。解绑后你们共享的页面只剩各自能看到。继续吗？</p>
          <div class="row">
            <button class="btn btn-danger" type="button" :disabled="busy" @click="requestUnbind(couple.couple.uid)">发出解绑请求</button>
            <button class="btn" type="button" @click="askUnbind = false">再想想</button>
          </div>
        </div>
      </template>

      <template v-else-if="couple?.status === 'pending' && couple.couple">
        <div class="person">
          <Avatar :name="couple.couple.partner.nickname" :uid="couple.couple.partner.avatar_attachment_uid" :size="42" />
          <div>
            <div class="name">{{ couple.couple.partner.nickname }}</div>
            <div class="muted sub">{{ couple.couple.requested_by_me ? '等待 ta 确认' : '等待你的确认' }}</div>
          </div>
        </div>
        <div class="row">
          <!-- 发起方只能撤回；接受/拒绝只给接收方 -->
          <button v-if="couple.couple.requested_by_me" class="btn" type="button" @click="withdrawRequest(couple.couple.uid)">
            撤回请求
          </button>
          <template v-else>
            <button class="btn btn-primary" type="button" @click="acceptCouple(couple.couple.uid)">接受绑定</button>
            <button class="btn btn-danger" type="button" @click="declineCouple(couple.couple.uid)">拒绝</button>
          </template>
        </div>
      </template>

      <template v-else>
        <p class="muted sub">还没有绑定。搜 ta 的名字，发出请求，ta 接受后你们就是情侣了。</p>
        <div class="row">
          <input v-model="q" class="field" placeholder="搜名字或账号" @input="search" />
        </div>
        <ul v-if="results.length" class="users">
          <li v-for="u in results" :key="u.uid" class="person">
            <Avatar :name="u.nickname" :uid="u.avatar_attachment_uid" :size="34" />
            <span class="name">{{ u.nickname }} <span class="muted">@{{ u.username }}</span></span>
            <span class="spacer" />
            <button class="btn" type="button" @click="requestCouple(u.username)">绑定</button>
          </li>
        </ul>
      </template>
    </section>

    <section class="card section">
      <h2 class="t">屏蔽</h2>
      <p v-if="!blocks.length" class="muted sub">不想让谁看到你，去 ta 的主页点「屏蔽」。被你屏蔽的人看不到你写的任何一页。</p>
      <div v-for="b in blocks" :key="b.user.uid" class="person">
        <Avatar :name="b.user.nickname" :uid="b.user.avatar_attachment_uid" :size="34" />
        <span class="name">{{ b.user.nickname }}</span>
        <span class="spacer" />
        <button class="btn" type="button" @click="unblock(b.user.uid)">取消屏蔽</button>
      </div>
    </section>
    </template>
  </div>
</template>

<style scoped>
.confirm-box { margin-top: var(--sp-10); padding: var(--sp-12) var(--sp-14); border: 1px solid var(--color-line); border-radius: var(--r-md); background: var(--color-sunken); display: flex; flex-direction: column; gap: var(--sp-8); }
.guide-card { display: flex; flex-direction: column; align-items: stretch; }
.guide-art { width: 132px; height: 132px; object-fit: contain; align-self: center; margin: var(--sp-2) 0 var(--sp-4); animation: rise 420ms var(--e-out) both; }
:global(:root[data-theme='dark'] .guide-art) { background: var(--color-art-plate); border-radius: 26px; padding: var(--sp-8); box-sizing: content-box; }
.page {
  max-width: 620px;
  margin: 0 auto;
  padding: var(--sp-16) var(--sp-14) var(--sp-30);
  display: flex;
  flex-direction: column;
  gap: var(--sp-12);
}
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
.person {
  display: flex;
  align-items: center;
  gap: var(--sp-10);
}
.name {
  font-weight: 600;
  font-size: var(--fs-body-s);
}
.name.link {
  text-decoration: none;
  color: inherit;
}
.sub {
  font-size: var(--fs-caption);
  margin: var(--sp-2) 0 0;
}
.label-2 {
  font-size: var(--fs-13);
  margin: var(--sp-4) 0 0;
}
.row {
  display: flex;
  gap: var(--sp-8);
  flex-wrap: wrap;
}
.users {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--sp-10);
}
.spacer {
  flex: 1;
}
.steps {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  gap: var(--sp-6);
}
.steps li {
  flex: 1;
  text-align: center;
  font-size: var(--fs-13);
  padding: var(--sp-8) var(--sp-4);
  border-radius: 10px;
  background: var(--color-sunken, var(--color-paper));
  color: var(--color-ink-2);
}
.steps li.on {
  background: var(--color-a-ink);
  color: var(--color-on-primary, #fff);
  font-weight: 600;
}
.steps li.done {
  color: var(--color-ink);
}
</style>
