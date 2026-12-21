/**
 * 进程内调度器：单实例部署，用 setInterval 即可（不引入队列/cron 依赖）。
 * 任务需幂等：重启、重复执行都不会出错（推送靠 notify_log 去重）。
 */
type Job = { name: string; everyMs: number; run: () => unknown | Promise<unknown> };

export function startScheduler(jobs: Job[], log: (msg: string) => void): () => void {
  const timers = jobs.map((job) => {
    const tick = async () => {
      try {
        await job.run();
      } catch (e) {
        log(`[scheduler] ${job.name} 失败: ${(e as Error).message}`);
      }
    };
    // 启动 1 分钟后先跑一次，避免与启动迁移抢 IO
    const first = setTimeout(tick, 60_000);
    const every = setInterval(tick, job.everyMs);
    first.unref();
    every.unref();
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  });
  return () => timers.forEach((stop) => stop());
}
