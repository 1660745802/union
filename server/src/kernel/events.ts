/**
 * 进程内事件总线（同步、无持久化）。
 *
 * 模块之间「谁在条目发生后要做事」的接缝：发布方只管 emit，订阅方自己决定。
 * 目前只有 entries → notify（伴侣新内容推送）。发布方用 `tx` 的 `afterCommit`
 * 保证事件只在事务提交成功后发出，见 `kernel/db`。
 */

/** 条目创建/更新后广播的最小信息（不含正文）。 */
export interface EntryEventPayload {
  authorId: number;
  entry: {
    uid: string;
    visibility: string;
    kind: string;
    is_plan?: boolean;
    source?: string;
  };
}

export interface EventMap {
  'entry:created': EntryEventPayload;
  'entry:updated': EntryEventPayload;
}

type Handler<K extends keyof EventMap> = (payload: EventMap[K]) => void;

const handlers = new Map<keyof EventMap, Set<Handler<never>>>();

/** 订阅事件；返回取消订阅函数。 */
export function on<K extends keyof EventMap>(event: K, handler: Handler<K>): () => void {
  let set = handlers.get(event);
  if (!set) {
    set = new Set();
    handlers.set(event, set);
  }
  set.add(handler as Handler<never>);
  return () => set!.delete(handler as Handler<never>);
}

/** 广播事件；单个订阅者抛错不影响其他订阅者。 */
export function emit<K extends keyof EventMap>(event: K, payload: EventMap[K]): void {
  const set = handlers.get(event);
  if (!set) return;
  for (const handler of [...set]) {
    try {
      (handler as Handler<K>)(payload);
    } catch (e) {
      console.warn(`[events] handler for ${String(event)} failed: ${(e as Error).message}`);
    }
  }
}
