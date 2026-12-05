/**
 * Внутренний планировщик: запускает служебные задания внутри контейнера приложения.
 * Включается переменной ENABLE_INTERNAL_SCHEDULER=true. Вызывает служебные адреса приложения с CRON_SECRET.
 */

type Job = { name: string; path: string; everyMs: number; firstDelayMs: number; method?: "GET" | "POST" };

const MIN = 60_000;

function jobs(): Job[] {
  const gaudiEveryMin = Math.max(5, Number(process.env.GAUDI_SYNC_INTERVAL_MIN ?? 60) || 60);
  const list: Job[] = [
    { name: "process-sessions", path: "/api/cron/process-sessions", everyMs: 1 * MIN, firstDelayMs: 20_000 },
    { name: "reconcile-semesters", path: "/api/cron/reconcile-semesters", everyMs: 30 * MIN, firstDelayMs: 2 * MIN },
    { name: "retry-integration-dlq", path: "/api/cron/retry-integration-dlq", everyMs: 10 * MIN, firstDelayMs: 3 * MIN },
    { name: "dlq-metrics", path: "/api/cron/dlq-metrics", everyMs: 15 * MIN, firstDelayMs: 4 * MIN, method: "GET" },
  ];
  if (process.env.GAUDI_API_URL && process.env.GAUDI_API_KEY) {
    list.push({ name: "sync-gaudi", path: "/api/cron/sync-gaudi", everyMs: gaudiEveryMin * MIN, firstDelayMs: 30_000 });
  }
  if (process.env.SCHEDULE_API_URL) {
    const scheduleEveryMin = Math.max(5, Number(process.env.SCHEDULE_SYNC_INTERVAL_MIN ?? 15) || 15);
    list.push({ name: "sync-schedule", path: "/api/cron/sync-schedule", everyMs: scheduleEveryMin * MIN, firstDelayMs: 90_000 });
  }
  return list;
}

let started = false;

export function startInternalScheduler() {
  if (started) return;
  started = true;
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.warn("[scheduler] CRON_SECRET не задан, планировщик не запущен");
    return;
  }
  const port = process.env.PORT ?? "3000";
  const base = `http://127.0.0.1:${port}`;

  for (const job of jobs()) {
    let running = false;
    const run = async () => {
      if (running) return;
      running = true;
      try {
        const res = await fetch(`${base}${job.path}`, {
          method: job.method ?? "POST",
          headers: { "x-cron-secret": secret },
          signal: AbortSignal.timeout(10 * MIN),
        });
        if (!res.ok) console.warn(`[scheduler] ${job.name}: HTTP ${res.status}`);
      } catch (e) {
        console.warn(`[scheduler] ${job.name}: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        running = false;
      }
    };
    const first = setTimeout(() => {
      void run();
      const timer = setInterval(() => void run(), job.everyMs);
      (timer as unknown as { unref?: () => void }).unref?.();
    }, job.firstDelayMs);
    (first as unknown as { unref?: () => void }).unref?.();
  }
  console.log("[scheduler] запущен:", jobs().map((j) => j.name).join(", "));
}
