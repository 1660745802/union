import { reactive } from 'vue';

interface ToastItem {
  id: number;
  text: string;
  tone: 'info' | 'error' | 'success';
}

const state = reactive<{ items: ToastItem[] }>({ items: [] });
let seq = 1;

export function useToast() {
  function push(text: string, tone: ToastItem['tone'] = 'info'): void {
    const id = seq++;
    state.items.push({ id, text, tone });
    setTimeout(() => {
      const i = state.items.findIndex((t) => t.id === id);
      if (i >= 0) state.items.splice(i, 1);
    }, 2600);
  }
  return {
    items: state.items,
    info: (t: string) => push(t, 'info'),
    success: (t: string) => push(t, 'success'),
    error: (t: string) => push(t, 'error'),
  };
}

export function errorMessage(err: unknown, fallback = '出错了'): string {
  // 只用后端给的中文文案；英文、状态码一律换成兜底
  if (err instanceof Error && /[\u4e00-\u9fa5]/.test(err.message) && !/[（(]\d{3}[）)]/.test(err.message)) return err.message;
  return fallback;
}
