<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError } from '../api/client.js';
import { miniappsApi, openMiniappEvents, type Miniapp, type MiniappDetail } from '../api/miniapps.js';
import { focusFirstInDialog, trapDialogFocus } from '../composables/focusTrap.js';
import { useToast, errorMessage } from '../composables/toast.js';
import { useAuthStore } from '../stores/auth.js';
import Avatar from '../components/Avatar.vue';
import InlineError from '../components/InlineError.vue';

const route = useRoute();
const router = useRouter();
const toast = useToast();
const auth = useAuthStore();

const apps = shallowRef<Miniapp[]>([]);
const loading = ref(true);
const current = ref<MiniappDetail | null>(null);
const frame = ref<HTMLIFrameElement | null>(null);
const frameReady = ref(false);
const iframeTitle = ref('');
/** 每次打开小应用生成新的随机会话 id；桥消息必须带上它（配合 ev.source 校验）。 */
const sessionId = ref(newSessionId());
function newSessionId(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}
const scoreBoard = ref<Array<{ username: string; nickname: string; score: number }>>([]);
const presence = ref(0);
const granting = ref<string | null>(null);

let closeEvents: (() => void) | null = null;
let frameWindow: Window | null = null;

const entryUrl = computed(() => {
  const detail = current.value;
  if (!detail) return '';
  const entry = String(detail.manifest.entry ?? 'index.html');
  // 会话 id 放在 hash 里：不会发到服务器，只有本次打开的 iframe 知道
  return `/miniapps/${detail.app.slug}/${entry}#union-session=${sessionId.value}`;
});

const granted = ref<string[]>([]);
const needsGrant = computed(() => (current.value?.app.capabilities ?? []).filter((c) => !granted.value.includes(c)));
/**
 * 桥协议表（方法与能力、敏感标记、授权文案）由服务端 `/sdk/bridge.json` 提供，
 * 与 Android 宿主同源，不在两端各写一份。加载失败时拒绝打开小应用（fail-closed）。
 */
interface BridgeCapabilitySpec {
  name: string;
  sensitive: boolean;
  consent?: string;
}
interface BridgeSpec {
  version: number;
  capabilities: BridgeCapabilitySpec[];
  methods: Array<{ method: string; capability: string | null }>;
}
const bridgeSpec = ref<BridgeSpec | null>(null);
let bridgeSpecPromise: Promise<BridgeSpec> | null = null;
function loadBridgeSpec(): Promise<BridgeSpec> {
  if (!bridgeSpecPromise) {
    bridgeSpecPromise = fetch('/sdk/bridge.json')
      .then((r) => {
        if (!r.ok) throw new Error('bridge spec');
        return r.json() as Promise<BridgeSpec>;
      })
      .then((spec) => {
        if (!spec || !Array.isArray(spec.methods) || !Array.isArray(spec.capabilities)) throw new Error('bridge spec');
        return spec;
      })
      .catch((err: unknown) => {
        bridgeSpecPromise = null;
        throw err;
      });
  }
  return bridgeSpecPromise;
}
function capSensitive(name: string): boolean {
  return Boolean(bridgeSpec.value?.capabilities.find((c) => c.name === name)?.sensitive);
}
/** 授权后 +1 重挂 iframe，让应用带着新授权立刻重开 */
const frameKey = ref(0);
/**
 * 沙盒 iframe 的布局视口修正系数。部分 Chromium 在 devicePixelRatio > 1 时会把
 * sandbox（无 allow-same-origin）iframe 的视口按 1/dpr 缩小，页面只占左半宽；
 * 启动时用一个探针 iframe 实测一次：正常浏览器得 1（不做变换），异常浏览器得 dpr。
 */
const frameScale = ref(1);
const frameHeightCss = computed(() => (current.value?.app.orientation === 'landscape' ? '60vh' : '75vh'));
const frameStyle = computed<Record<string, string>>(() => {
  const s = frameScale.value;
  if (s > 1.01) {
    return { width: `${s * 100}%`, height: `${s * 100}%`, transform: `scale(${1 / s})`, transformOrigin: 'top left' };
  }
  const base: Record<string, string> = { width: '100%', height: '100%' };
  return base;
});
function probeSandboxViewport(): Promise<number> {
  return new Promise((resolve) => {
    const W = 300;
    const probe = document.createElement('iframe');
    probe.setAttribute('sandbox', 'allow-scripts');
    probe.setAttribute('aria-hidden', 'true');
    probe.tabIndex = -1;
    probe.style.cssText = `position:fixed;left:0;top:0;width:${W}px;height:40px;border:0;opacity:0;pointer-events:none;z-index:-1`;
    // 等一帧让沙盒 iframe 完成布局再报宽度（立刻报会拿到 0）
    probe.srcdoc = `<!doctype html><body><script>setTimeout(function(){parent.postMessage({__unionProbe:1,iw:innerWidth},'*')},60)<\/script></body>`;
    let settled = false;
    const done = (scale: number) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMsg);
      probe.remove();
      resolve(scale);
    };
    const onMsg = (ev: MessageEvent) => {
      if (ev.source !== probe.contentWindow) return;
      const d = ev.data as { __unionProbe?: number; iw?: number } | null;
      if (d && d.__unionProbe === 1 && typeof d.iw === 'number' && d.iw > 0) done(W / d.iw);
    };
    window.addEventListener('message', onMsg);
    document.body.appendChild(probe);
    window.setTimeout(() => done(1), 700);
  });
}
/** Esc 关闭授权抽屉（等同「暂不」），Tab 在抽屉内循环 */
const grantSheetRef = ref<HTMLElement | null>(null);
const grantTrigger = ref<HTMLElement | null>(null);
function onKeydown(ev: KeyboardEvent) {
  if (!current.value || !grantSheet.value) return;
  if (ev.key === 'Escape') {
    ev.stopPropagation();
    rejectGrant();
    return;
  }
  trapDialogFocus(ev, grantSheetRef.value);
}

const loadErr = ref(false);
async function loadApps() {
  loading.value = true;
  try {
    apps.value = await miniappsApi.list();
    loadErr.value = false;
  } catch {
    loadErr.value = true; // 取失败 ≠ 还没有内容：不冒充空态
  } finally {
    loading.value = false;
  }
}

async function open(slug: string) {
  closePlayer(false);
  sessionId.value = newSessionId();
  const activeSession = sessionId.value;
  try {
    bridgeSpec.value = await loadBridgeSpec();
    const detail = await miniappsApi.detail(slug);
    if (sessionId.value !== activeSession) return;
    current.value = detail;
    granted.value = await miniappsApi.grants(slug).catch(() => []);
    if (sessionId.value !== activeSession) return;
    // 基础能力（storage / scores / realtime / haptic）与 Android 对齐：静默授予；敏感能力留给用户当场同意
    const baseMissing = (detail.app.capabilities ?? []).filter((c) => !granted.value.includes(c) && !capSensitive(c));
    for (const c of baseMissing) {
      await miniappsApi.grant(slug, c).catch(() => {});
    }
    if (sessionId.value !== activeSession) return;
    if (baseMissing.length) granted.value = await miniappsApi.grants(slug).catch(() => granted.value);
    scoreBoard.value = await miniappsApi.scoreList(slug, 10).catch(() => []);
    if (sessionId.value !== activeSession) return;
    grantSheet.value = needsGrant.value.length > 0; // 只在有敏感能力待同意时弹抽屉；用户可「暂不」跳过
    frameReady.value = false;
    iframeTitle.value = detail.app.name;
  } catch (err) {
    if (sessionId.value === activeSession) toast.error(errorMessage(err, '没打开，再试一次'));
  }
}

function closePlayer(syncRoute = true) {
  closeEvents?.();
  closeEvents = null;
  current.value = null;
  pendingGrants.clear();
  askedGrants.value = [];
  grantSheet.value = false;
  frameWindow = null;
  frameReady.value = false;
  presence.value = 0;
  if (syncRoute && route.params.slug) {
    void router.push('/play');
  }
}

/** 能力的中文说明（标题 + 一句人话），授权抽屉逐项解释「它能做什么」 */
const CAP_META: Record<string, { title: string; desc: string }> = {
  storage: { title: '保存进度', desc: '记住你上次玩到哪儿' },
  haptic: { title: '震动反馈', desc: '操作时轻轻震一下（手机支持时）' },
  timeline: { title: '发到时间轴（只有我们俩）', desc: '把结果发到时间轴上，只有你们俩能看到' },
  notify: { title: '发送提醒', desc: '发一条提醒通知给你和 ta' },
  photos: { title: '随机照片', desc: '只看你和 ta 互相可见的照片' },
  scores: { title: '分数榜', desc: '把成绩记到分数榜' },
  realtime: { title: '一起玩', desc: '你一步、ta 一步，马上就能看到' },
};
const CAP_ICON: Record<string, string> = {
  storage: 'M6 4h12v16l-6-4-6 4z',
  haptic: 'M8 4h8v16H8zM11 17h2',
  timeline: 'M12 7v5l3 2M12 21a9 9 0 100-18 9 9 0 000 18z',
  notify: 'M6 17h12l-1.5-2V10a4.5 4.5 0 00-9 0v5zM10 20h4',
  photos: 'M4 6h16v12H4zM8 13l3-3 3 4 2-2 3 4',
  scores: 'M8 4h8v4a4 4 0 01-8 0zM8 6H5v1a3 3 0 003 3M16 6h3v1a3 3 0 01-3 3M12 12v4M8 20h8',
  realtime: 'M5 12a7 7 0 0114 0M8 15a3 3 0 016 0M12 18h.01',
};
function capMeta(c: string): { title: string; desc: string } {
  return CAP_META[c] ?? { title: c, desc: '' };
}

/**
 * 自助授权：抽屉里列出「待允许」的能力（首次打开未授权的 + 应用主动申请的）。
 * 应用发 grant 请求时只记下来，绝不直接调接口；只有用户点「允许」才落库（与 Android 原生确认弹窗一致）。
 */
const askedGrants = ref<string[]>([]);
const grantSheet = ref(false);
watch(grantSheet, (open) => {
  if (open) {
    grantTrigger.value = (document.activeElement as HTMLElement | null) ?? null;
    void nextTick(() => focusFirstInDialog(grantSheetRef.value));
  } else {
    grantTrigger.value?.focus();
    grantTrigger.value = null;
  }
});
/** 待回给应用的 grant 请求回复函数，按能力 id 分组 */
const pendingGrants = new Map<string, Array<(data: unknown) => void>>();
const sheetList = computed(() => Array.from(new Set([...needsGrant.value, ...askedGrants.value])));

function askGrantSheet(): void {
  if (!needsGrant.value.length && !askedGrants.value.length) return;
  grantSheet.value = true;
}

async function grantAll() {
  if (!current.value || granting.value !== null) return;
  const caps = [...sheetList.value];
  if (!caps.length) return;
  granting.value = caps[0] ?? 'all';
  try {
    for (const c of caps) {
      await miniappsApi.grant(current.value.app.slug, c);
    }
    granted.value = await miniappsApi.grants(current.value.app.slug);
    askedGrants.value = [];
    grantSheet.value = false;
    const hadPending = caps.some((c) => (pendingGrants.get(c)?.length ?? 0) > 0);
    for (const c of caps) {
      for (const reply of pendingGrants.get(c) ?? []) reply({ granted: true });
      pendingGrants.delete(c);
    }
    toast.success('已允许');
    // 只有不是由运行中应用挂起申请时（例如首次打开预弹抽屉），才重载 iframe；运行中按需授权保留当前页面状态
    if (!hadPending) frameKey.value += 1;
  } catch (err) {
    toast.error(errorMessage(err, '授权没成功，再试一次'));
  } finally {
    granting.value = null;
  }
}

/**
 * 使用能力前确认授权：基础能力静默授权并落库（服务端同样强制校验），
 * 敏感能力打开抽屉等用户点「允许/暂不」，与 Android ensureGranted 一致。
 */
function ensureGranted(cap: string): Promise<boolean> {
  const detail = current.value;
  if (!detail) return Promise.resolve(false);
  if (!(detail.app.capabilities ?? []).includes(cap)) return Promise.resolve(false);
  if (granted.value.includes(cap)) return Promise.resolve(true);
  if (!capSensitive(cap)) {
    return miniappsApi
      .grant(detail.app.slug, cap)
      .then(() => miniappsApi.grants(detail.app.slug))
      .then((g) => {
        granted.value = g;
        return true;
      })
      .catch(() => false);
  }
  return new Promise((resolve) => {
    const list = pendingGrants.get(cap) ?? [];
    list.push((data) => resolve(Boolean((data as { granted?: boolean } | null)?.granted)));
    pendingGrants.set(cap, list);
    if (!askedGrants.value.includes(cap)) askedGrants.value = [...askedGrants.value, cap];
    grantSheet.value = true;
  });
}

/** 「暂不」：只收起抽屉并回复应用「没允许」，不落库、不退出游戏 */
function rejectGrant(): void {
  grantSheet.value = false;
  for (const replies of pendingGrants.values()) {
    for (const reply of replies) reply({ granted: false });
  }
  pendingGrants.clear();
  askedGrants.value = [];
}

function sendToFrame(msg: Record<string, unknown>) {
  // iframe 是不透明源（sandbox 无 allow-same-origin），targetOrigin 只能是 '*'；靠 session 防串台
  // 示例脚本可能在 iframe load 前就发请求：直接取当前 contentWindow，不依赖 @load 赋值。
  const target = frame.value?.contentWindow ?? frameWindow;
  // 响应式 Proxy 无法结构化克隆（DataCloneError），统一深拷贝为纯数据。
  const plain = JSON.parse(JSON.stringify({ __union: 1, session: sessionId.value, ...msg }));
  target?.postMessage(plain, '*');
}

async function onFrameMessage(ev: MessageEvent) {
  const iframeEl = frame.value;
  if (!iframeEl || ev.source !== iframeEl.contentWindow) return;
  const msg = ev.data as { __union?: number; session?: string; type?: string; id?: number; method?: string; params?: Record<string, unknown> };
  if (!msg || msg.__union !== 1 || msg.session !== sessionId.value) return;
  if (msg.type === 'ready') {
    frameReady.value = true;
    return;
  }
  if (msg.type !== 'request' || !current.value) return;
  const slug = current.value.app.slug;
  const reply = (data: unknown) => sendToFrame({ type: 'response', id: msg.id, data });
  const fail = (err: unknown) => sendToFrame({ type: 'response', id: msg.id, error: errorMessage(err, '没成功，再试一次') });

  // 方法→能力→是否敏感 全部来自桥协议表；除 grant 外的能力方法都必须先拿到用户授权（服务端同时强制校验）
  const method = String(msg.method);
  const methodSpec = bridgeSpec.value?.methods.find((m) => m.method === method);
  if (bridgeSpec.value && !methodSpec) {
    fail(new ApiError('UNKNOWN', `不支持的方法 ${method}`, 400));
    return;
  }
  const cap = methodSpec?.capability ?? null;
  if (cap && !(await ensureGranted(cap))) {
    const declaredCap = (current.value.app.capabilities ?? []).includes(cap);
    fail(new ApiError('FORBIDDEN', declaredCap ? '你没有允许这项权限，可以稍后再试' : '这个应用没有声明这项权限', 403));
    return;
  }

  switch (method) {
    case 'ready':
      // 规范回复（与 Android 宿主一致）：app 只含稳定字段，不暴露安装/体积等元数据
      reply({
        app: {
          slug: current.value.app.slug,
          name: current.value.app.name,
          mode: current.value.app.mode,
          capabilities: current.value.app.capabilities ?? [],
        },
        me: auth.user ? { uid: auth.user.uid, username: auth.user.username, nickname: auth.user.nickname } : null,
        couple: current.value.scope.couple,
      });
      return;
    case 'grant': {
      const capName = String(msg.params?.capability ?? '');
      // 只记录意图：已允许的立即回 true；未允许的放进抽屉，等用户点「允许/暂不」
      ensureGranted(capName).then((ok) => reply({ granted: ok }));
      return;
    }
    case 'state.get':
      miniappsApi.stateGet(slug).then((state) => reply({ state })).catch(fail);
      return;
    case 'state.set':
      miniappsApi
        .stateSet(
          slug,
          String(msg.params?.key ?? ''),
          String(msg.params?.value ?? ''),
          (msg.params?.expected_rev as number | null) ?? null,
        )
        .then((r) => reply(r))
        .catch(fail);
      return;
    case 'state.clear':
      miniappsApi.stateClear(slug).then(() => reply({ cleared: true })).catch(fail);
      return;
    case 'scores.submit':
      miniappsApi
        .scoreSubmit(slug, Number(msg.params?.score ?? 0), (msg.params?.meta as Record<string, unknown>) ?? null)
        .then((r) => reply(r))
        .catch(fail);
      return;
    case 'scores.list':
      miniappsApi.scoreList(slug, Number(msg.params?.limit ?? 20)).then((items) => reply({ items })).catch(fail);
      return;
    case 'photos.random':
      miniappsApi.photosRandom(slug, Number(msg.params?.count ?? 1)).then((items) => reply({ items })).catch(fail);
      return;
    case 'timeline.post':
      miniappsApi
        .timelinePost(slug, String(msg.params?.content ?? ''), (msg.params?.attachment_uids as string[] | undefined) ?? [])
        .then((r) => reply(r))
        .catch(fail);
      return;
    case 'realtime.connect':
      if (!closeEvents) {
        closeEvents = openMiniappEvents(slug, (e) => {
          if (e.type === 'presence' && typeof e.count === 'number') {
            presence.value = e.count;
            sendToFrame({ type: 'event', event: 'presence', payload: { count: e.count } });
          } else {
            sendToFrame({ type: 'event', event: 'message', payload: { from: e.from, data: e.payload } });
          }
        });
      }
      reply({ connected: true });
      return;
    case 'realtime.send':
      miniappsApi.publish(slug, msg.params?.payload ?? null).then((r) => reply(r)).catch(fail);
      return;
    case 'realtime.presence':
      miniappsApi.presence(slug).then((count) => reply({ count })).catch(fail);
      return;
    case 'notify':
      toast.info(String(msg.params?.text ?? ''));
      reply({ ok: true });
      return;
    case 'haptic':
      if (navigator.vibrate) navigator.vibrate(msg.params?.style === 'heavy' ? 30 : 12);
      reply({ ok: true });
      return;
    case 'title':
      iframeTitle.value = String(msg.params?.title ?? current.value.app.name);
      reply({ ok: true });
      return;
    case 'close':
      closePlayer();
      reply({ ok: true });
      return;
    default:
      fail(new ApiError('UNKNOWN', `不支持的方法 ${method}`, 400));
  }
}

function onIframeLoad() {
  frameWindow = frame.value?.contentWindow ?? null;
}

onMounted(async () => {
  window.addEventListener('message', onFrameMessage);
  window.addEventListener('keydown', onKeydown);
  frameScale.value = await probeSandboxViewport();
  await loadApps();
  const slug = route.params.slug as string | undefined;
  if (slug) await open(slug);
});

onBeforeUnmount(() => {
  window.removeEventListener('message', onFrameMessage);
  window.removeEventListener('keydown', onKeydown);
  closePlayer(false);
});

watch(
  () => route.params.slug,
  (slug) => {
    const s = typeof slug === 'string' && slug ? slug : '';
    if (s) {
      if (current.value?.app.slug !== s) void open(s);
    } else if (current.value) {
      closePlayer(false);
    }
  },
);

function go(slug: string) {
  void router.push(`/play/${slug}`);
}

defineExpose({ loadApps, open });
</script>

<template>
  <div class="page flex flex-col gap-4">
    <div>
      <h1 class="h">工具箱</h1>
      <p class="sub-h">两个人一起用的小工具</p>
    </div>

    <section v-if="!current" class="flex flex-col gap-3">
      <div v-if="loading" class="muted text-sm">加载中…</div>
      <InlineError v-else-if="loadErr" @retry="loadApps" />
      <div v-else-if="!apps.length" class="card text-sm">
        <template v-if="auth.user?.role === 'admin'">
          这里还没有小工具。你可以在
          <RouterLink to="/admin" class="text-a-ink underline">管理后台</RouterLink>
          添加，添加好就会出现在这里。
        </template>
        <template v-else>这里还没有小工具，过几天再来看看。</template>
      </div>
      <button
        v-for="app in apps"
        :key="app.uid"
        class="card vcard flex min-h-[72px] items-center gap-3 px-4 py-3 text-left"
        @click="go(app.slug)"
      >
        <div class="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-paper-2 text-xl">
          <img v-if="app.icon" :src="`/miniapps/${app.slug}/${app.icon}`" class="h-10 w-10 rounded-lg object-cover" alt="" />
          <span v-else>{{ app.name.slice(0, 1) }}</span>
        </div>
        <div class="min-w-0 flex-1">
          <p class="truncate font-bold">{{ app.name }}</p>
          <p class="muted text-xs">
            {{ app.mode === 'realtime' ? '一起玩' : app.mode === 'async' ? '轮流玩' : app.mode === 'same-screen' ? '同一台手机' : '一个人玩' }}
          </p>
        </div>
        <span class="text-sm text-a-ink">打开</span>
      </button>
    </section>

    <section v-else class="flex flex-col gap-3">
      <div class="flex items-center gap-2">
        <button class="btn btn-ghost text-sm" @click="closePlayer()">← 返回</button>
        <p class="flex-1 truncate font-bold">{{ iframeTitle }}</p>
        <span v-if="presence" class="rounded-full bg-b-soft px-2 py-0.5 text-xs text-b">{{ presence }} 人在线</span>
        <button v-if="needsGrant.length && !grantSheet" class="btn btn-ghost text-sm" type="button" @click="askGrantSheet">权限</button>
      </div>

      <div class="mp-frame w-full" :style="{ height: frameHeightCss }">
        <!-- 只给 allow-scripts：应用是唯一不可信的第三方代码，令牌永远不进入 iframe -->
        <iframe
          :key="frameKey"
          ref="frame"
          :src="entryUrl"
          sandbox="allow-scripts"
          class="mp-iframe"
          :style="frameStyle"
          :title="current.app.name"
          @load="onIframeLoad"
        />
      </div>

      <div v-if="scoreBoard.length" class="card text-sm">
        <p class="font-bold">分数榜</p>
        <ul class="mt-1 flex flex-col gap-1">
          <li v-for="(s, i) in scoreBoard" :key="`${s.username}-${i}`" class="flex items-center gap-2">
            <span class="muted w-5 text-xs">{{ i + 1 }}</span>
            <Avatar :seed="s.username" :name="s.nickname || s.username" :size="20" />
            <span class="flex-1 truncate text-xs">{{ s.nickname || s.username }}</span>
            <span class="font-mono text-xs">{{ s.score }}</span>
          </li>
        </ul>
      </div>
    </section>

    <!-- 能力授权：底部抽屉（桌面居中卡片），逐项用人话 + 图标解释 -->
    <Teleport to="body">
      <div v-if="current && grantSheet && sheetList.length" class="g-scrim" @click.self="rejectGrant">
        <div ref="grantSheetRef" class="g-sheet" role="dialog" aria-modal="true" aria-labelledby="g-title">
          <span class="g-handle" aria-hidden="true"></span>
          <div class="g-app">
            <span class="g-app-ic" aria-hidden="true">{{ current.app.name.slice(0, 1) }}</span>
            <h2 id="g-title" class="g-title">「{{ current.app.name }}」想使用：</h2>
          </div>
          <ul class="g-list">
            <li v-for="c in sheetList" :key="c" class="g-item">
              <span class="g-ic" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path :d="CAP_ICON[c] ?? 'M5 12h14'" /></svg>
              </span>
              <span class="g-txt">
                <span class="g-name">{{ capMeta(c).title }}</span>
                <span v-if="capMeta(c).desc" class="g-desc">{{ capMeta(c).desc }}</span>
              </span>
            </li>
          </ul>
          <p class="g-note">点「允许」后原来的页面还在，不会丢。不想用可以点「暂不」。</p>
          <div class="g-acts">
            <button class="btn btn-primary" type="button" :disabled="granting !== null" @click="grantAll">
              {{ granting ? '允许中…' : '允许' }}
            </button>
            <button class="btn" type="button" :disabled="granting !== null" @click="rejectGrant">暂不</button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.mp-frame {
  position: relative;
  overflow: hidden;
  border: 1px solid var(--color-line);
  border-radius: var(--r-card);
  background: var(--color-paper);
}
.mp-iframe {
  display: block;
  border: 0;
}

/* ---- 能力授权抽屉（DESIGN-SYSTEM §5 弹层：scrim + 28 圆角 + 底部抽屉） ---- */
.g-scrim {
  position: fixed;
  inset: 0;
  z-index: 120;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: var(--scrim);
  -webkit-backdrop-filter: blur(6px);
  backdrop-filter: blur(6px);
  animation: gScrimIn 200ms ease both;
}
@keyframes gScrimIn {
  from {
    opacity: 0;
  }
}
.g-sheet {
  width: 100%;
  max-width: 460px;
  max-height: 90vh;
  overflow-y: auto;
  box-sizing: border-box;
  background: var(--color-card);
  border-radius: var(--r-sheet) var(--r-sheet) 0 0;
  box-shadow: var(--sh-pop);
  padding: 0 var(--sp-18) calc(var(--sp-16) + env(safe-area-inset-bottom));
  animation: gSheetUp 280ms var(--e-out) both;
}
@keyframes gSheetUp {
  from {
    opacity: 0.6;
    transform: translateY(40px);
  }
}
.g-handle {
  display: block;
  width: 40px;
  height: 5px;
  border-radius: 3px;
  background: var(--color-line-ctl);
  margin: var(--sp-10) auto var(--sp-4);
}
.g-app {
  display: flex;
  align-items: center;
  gap: var(--sp-10);
  padding: var(--sp-8) var(--sp-2) var(--sp-2);
}
.g-app-ic {
  flex: none;
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 12px;
  background: var(--color-a-soft);
  color: var(--color-a-ink);
  font-weight: 700;
}
.g-title {
  margin: 0;
  font-size: var(--fs-title-2);
  font-weight: 700;
  color: var(--color-ink);
}
.g-list {
  list-style: none;
  margin: var(--sp-12) 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--sp-8);
}
.g-item {
  display: flex;
  align-items: flex-start;
  gap: var(--sp-12);
  padding: var(--sp-12) var(--sp-14);
  border-radius: var(--r-in);
  background: var(--color-paper);
  border: 1px solid var(--color-line);
}
.g-ic {
  flex: none;
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 12px;
  background: var(--color-card);
  border: 1px solid var(--color-line);
  color: var(--color-a-ink);
}
.g-txt {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
}
.g-name {
  font-size: var(--fs-15);
  font-weight: 600;
  color: var(--color-ink);
  line-height: 1.4;
}
.g-desc {
  font-size: var(--fs-13);
  color: var(--color-ink-2);
  line-height: 1.5;
}
.g-note {
  margin: var(--sp-12) var(--sp-2) 0;
  font-size: var(--fs-13);
  color: var(--color-ink-2);
  line-height: 1.6;
}
.g-acts {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--sp-10);
  margin-top: var(--sp-14);
}
.g-acts .btn {
  min-height: 48px;
  justify-content: center;
  font-weight: 600;
}
@media (min-width: 641px) {
  .g-scrim {
    align-items: center;
    padding: var(--sp-24);
  }
  .g-sheet {
    border-radius: var(--r-sheet);
    padding: var(--sp-22) var(--sp-22) var(--sp-20);
  }
  .g-handle {
    display: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .g-scrim,
  .g-sheet {
    animation: none;
  }
}
</style>
