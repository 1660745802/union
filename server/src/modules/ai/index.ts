export { aiRoutes } from './routes.js';
export { aiEnabled } from './client.js';

import { aiEnabled } from './client.js';
import { runModeration } from './moderation.js';
import { generateQuestionsIfNeeded } from './questions.js';
import { runHelperPost } from './helper.js';
import { runHelperComment } from './helper-comments.js';
import { runWeeklyReport } from './report.js';
import { runCopyTick } from './copy.js';

let running = false;

/**
 * 定时入口（每 5 分钟）：审核新公开内容；每周题库与周报、每月文案库补货、每天小助手帖各自按周期去重。
 * 未配置时直接返回；任何一步失败都不影响后面的步骤，也不抛错。
 */
export async function runAiTick(): Promise<void> {
  if (!aiEnabled() || running) return;
  running = true;
  try {
    for (const step of [runModeration, generateQuestionsIfNeeded, runHelperPost, runHelperComment, runWeeklyReport, runCopyTick]) {
      try {
        await step();
      } catch {
        /* 单步失败静默跳过 */
      }
    }
  } finally {
    running = false;
  }
}

/** 给 app.ts 的调度任务条目 */
export const aiJob = { name: 'ai-tick', everyMs: 5 * 60_000, run: () => runAiTick() };
