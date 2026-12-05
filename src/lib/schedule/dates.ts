/**
 * Даты по Бишкеку. Бишкек живёт по UTC+6 без перехода на летнее время, поэтому достаточно фиксированного сдвига.
 * Все даты здесь строки вида ГГГГ-ММ-ДД.
 */
const OFFSET_MS = 6 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(s: unknown): s is string {
  if (typeof s !== "string" || !ISO_DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Дата в Бишкеке для момента времени. */
export function bishkekDateOf(instant: Date): string {
  return new Date(instant.getTime() + OFFSET_MS).toISOString().slice(0, 10);
}

export function todayIso(now: Date = new Date()): string {
  return bishkekDateOf(now);
}

export function addDaysIso(dateIso: string, days: number): string {
  return new Date(Date.parse(`${dateIso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** День недели: 1 - понедельник, 7 - воскресенье. */
export function isoWeekday(dateIso: string): number {
  const d = new Date(`${dateIso}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

/** Понедельник недели, в которую попадает дата. */
export function mondayOf(dateIso: string): string {
  return addDaysIso(dateIso, 1 - isoWeekday(dateIso));
}

/** Момент времени для даты и часов:минут по Бишкеку. */
export function bishkekInstant(dateIso: string, hhmm: string): Date {
  const [h, m] = hhmm.split(":").map((x) => Number(x));
  return new Date(Date.parse(`${dateIso}T00:00:00Z`) + ((h || 0) * 60 + (m || 0)) * 60 * 1000 - OFFSET_MS);
}

/** Границы суток в Бишкеке: [начало, начало следующих). */
export function bishkekDayRange(dateIso: string): { start: Date; end: Date } {
  return { start: bishkekInstant(dateIso, "00:00"), end: bishkekInstant(addDaysIso(dateIso, 1), "00:00") };
}

export function datesBetween(fromIso: string, toIso: string, maxDays = 400): string[] {
  const out: string[] = [];
  for (let d = fromIso, i = 0; d <= toIso && i < maxDays; d = addDaysIso(d, 1), i += 1) out.push(d);
  return out;
}

export function formatDayLabel(dateIso: string): string {
  return new Date(`${dateIso}T12:00:00Z`).toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

export function formatShortDay(dateIso: string): string {
  return new Date(`${dateIso}T12:00:00Z`).toLocaleDateString("ru-RU", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

export function formatClock(instant: Date): string {
  const t = new Date(instant.getTime() + OFFSET_MS);
  return `${String(t.getUTCHours()).padStart(2, "0")}:${String(t.getUTCMinutes()).padStart(2, "0")}`;
}
