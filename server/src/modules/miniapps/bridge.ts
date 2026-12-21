/**
 * 小应用桥协议的唯一事实来源（single source of truth）。
 *
 * 宿主（Web PlayView / Android MiniappActivity）与 SDK（sdk.ts）都从这张表读取：
 *   - 方法 → 所需能力（capability），授权门控由表驱动，不在各宿主里手写；
 *   - 能力 → 是否敏感（sensitive）与授权提示文案（consent，`{app}` 为应用名占位符）。
 *
 * Web 运行时从 `GET /sdk/bridge.json` 拉取；Android 从 APK asset `miniapp-bridge.json` 读取
 * （由 `server/tests/miniapp-bridge.test.ts` 保证与这里导出的 JSON 一致）。
 */
export interface BridgeCapabilitySpec {
  name: string;
  sensitive: boolean;
  /** 敏感能力首次使用时的授权说明（`{app}` 会被替换为小应用名） */
  consent?: string;
}

export interface BridgeMethodSpec {
  method: string;
  /** null 表示该桥方法不需要能力授权（ready / grant / title / close） */
  capability: string | null;
}

export interface BridgeSpec {
  version: number;
  capabilities: BridgeCapabilitySpec[];
  methods: BridgeMethodSpec[];
}

export const BRIDGE_SPEC: BridgeSpec = {
  version: 1,
  capabilities: [
    { name: 'storage', sensitive: false },
    { name: 'scores', sensitive: false },
    { name: 'haptic', sensitive: false },
    { name: 'realtime', sensitive: false },
    { name: 'photos', sensitive: true, consent: '「{app}」想看看你们共享相册里的照片（只看你和 ta 互相可见的照片）' },
    { name: 'timeline', sensitive: true, consent: '「{app}」想把结果发到你们的时间轴上，只有你们俩能看到' },
    { name: 'notify', sensitive: true, consent: '「{app}」想给你发一条提醒' },
  ],
  methods: [
    { method: 'ready', capability: null },
    { method: 'grant', capability: null },
    { method: 'state.get', capability: 'storage' },
    { method: 'state.set', capability: 'storage' },
    { method: 'state.clear', capability: 'storage' },
    { method: 'scores.submit', capability: 'scores' },
    { method: 'scores.list', capability: 'scores' },
    { method: 'photos.random', capability: 'photos' },
    { method: 'timeline.post', capability: 'timeline' },
    { method: 'realtime.connect', capability: 'realtime' },
    { method: 'realtime.send', capability: 'realtime' },
    { method: 'realtime.presence', capability: 'realtime' },
    { method: 'notify', capability: 'notify' },
    { method: 'haptic', capability: 'haptic' },
    { method: 'title', capability: null },
    { method: 'close', capability: null },
  ],
};

/** 小应用 manifest 允许声明的能力集合 */
export const CAPABILITIES = new Set(BRIDGE_SPEC.capabilities.map((c) => c.name));

/** 需要用户当场同意的敏感能力集合 */
export const SENSITIVE_CAPABILITIES = new Set(BRIDGE_SPEC.capabilities.filter((c) => c.sensitive).map((c) => c.name));

const METHOD_CAPABILITY = new Map(BRIDGE_SPEC.methods.map((m) => [m.method, m.capability]));

export function methodCapability(method: string): string | null | undefined {
  return METHOD_CAPABILITY.get(method);
}

export function isKnownBridgeMethod(method: string): boolean {
  return METHOD_CAPABILITY.has(method);
}

/** 供 /sdk/bridge.json 与端上 asset 使用的稳定序列化（字段顺序固定，便于 diff / 漂移检查） */
export function bridgeSpecJson(): string {
  return `${JSON.stringify(BRIDGE_SPEC, null, 2)}\n`;
}
