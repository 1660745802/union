declare module 'lunar-javascript' {
  interface SolarLike {
    toYmd(): string;
    getLunar(): LunarLike;
  }
  interface LunarLike {
    getYear(): number;
    getMonth(): number;
    getDay(): number;
    getMonthInChinese(): string;
    getDayInChinese(): string;
    getSolar(): SolarLike;
  }
  export const Solar: { fromYmd(y: number, m: number, d: number): SolarLike };
  export const Lunar: { fromYmd(y: number, m: number, d: number): LunarLike };
  export const LunarMonth: { fromYm(y: number, m: number): { getDayCount(): number } | null };
}
