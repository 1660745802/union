import { reactive } from 'vue';

export interface ToastAction {
  label: string;
  onClick: () => void | Promise<void>;
}

interface ToastItem {
  id: number;
  text: string;
  tone: 'info' | 'error' | 'success';
  action?: ToastAction;
}

const state = reactive<{ items: ToastItem[] }>({ items: [] });
let seq = 1;

export function useToast() {
  function dismiss(id: number): void {
    const i = state.items.findIndex((t) => t.id === id);
    if (i >= 0) state.items.splice(i, 1);
  }
  function push(text: string, tone: ToastItem['tone'] = 'info', opts?: { duration?: number; action?: ToastAction }): void {
    const id = seq++;
    state.items.push({ id, text, tone, action: opts?.action });
    const ms = opts?.duration ?? (opts?.action ? 6000 : 2600);
    setTimeout(() => dismiss(id), ms);
  }
  return {
    items: state.items,
    dismiss,
    info: (t: string, opts?: { duration?: number; action?: ToastAction }) => push(t, 'info', opts),
    success: (t: string, opts?: { duration?: number; action?: ToastAction }) => push(t, 'success', opts),
    error: (t: string, opts?: { duration?: number; action?: ToastAction }) => push(t, 'error', opts),
  };
}

export function errorMessage(err: unknown, fallback = '出错了'): string {
  // 只用后端给的中文文案；英文、状态码一律换成兜底
  if (err instanceof Error && /[\u4e00-\u9fa5]/.test(err.message) && !/[（(]\d{3}[）)]/.test(err.message)) return err.message;
  return fallback;
}
