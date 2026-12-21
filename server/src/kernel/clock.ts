/** 时间统一 Unix 秒（业务）+ 毫秒（同步排序）。测试可用 nowFn 覆盖。 */
let nowFn: () => number = () => Date.now();

export function nowSec(): number {
  return Math.floor(nowFn() / 1000);
}
export function nowMs(): number {
  return nowFn();
}
export function setClock(fn: () => number): void {
  nowFn = fn;
}
export function resetClock(): void {
  nowFn = () => Date.now();
}
