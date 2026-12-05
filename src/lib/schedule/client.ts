import { parseTemplate, type ParsedTemplate } from "@/lib/schedule/plan";

export class ScheduleConfigError extends Error {}

/** Адрес недельного расписания Schedule (без ключа доступа), например https://schedule.gaudi.adam.edu.kg/ru/api/single_matrix */
export function scheduleUrl(): string | null {
  const v = process.env.SCHEDULE_API_URL?.trim();
  return v ? v : null;
}

export function isScheduleConfigured(): boolean {
  return scheduleUrl() !== null;
}

const RETRY_DELAYS_MS = [1_000, 3_000, 8_000];

/** Забирает недельный шаблон расписания. При сбое сети или ответе 5xx повторяет запрос. */
export async function fetchTemplate(): Promise<ParsedTemplate> {
  const url = scheduleUrl();
  if (!url) throw new ScheduleConfigError("SCHEDULE_API_URL не задан");

  let lastError: unknown = null;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      const res = await fetch(url, { headers: { Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(30_000) });
      if (res.status >= 400 && res.status < 500) throw new ScheduleConfigError(`Schedule ответил HTTP ${res.status}`);
      if (!res.ok) throw new Error(`Schedule ответил HTTP ${res.status}`);
      return parseTemplate(await res.json());
    } catch (e) {
      if (e instanceof ScheduleConfigError) throw e;
      lastError = e;
      if (attempt < RETRY_DELAYS_MS.length) await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
    }
  }
  throw new Error(`Не удалось получить расписание: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
}
