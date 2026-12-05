import { bishkekInstant, datesBetween, isoWeekday } from "@/lib/schedule/dates";

/** Одна строка недельного шаблона из Schedule. */
export type TemplateRow = {
  id: string;
  discipline: string;
  lector: string;
  lessonType: string;
  classroom: string;
  group: string;
  weekDay: number; // 1 - понедельник
  startTime: string; // ЧЧ:ММ
};

const WEEKDAYS: Record<string, number> = {
  понедельник: 1,
  вторник: 2,
  среда: 3,
  четверг: 4,
  пятница: 5,
  суббота: 6,
  воскресенье: 7,
};

export function parseWeekDayName(raw: unknown): number | null {
  const n = WEEKDAYS[String(raw ?? "").trim().toLowerCase()];
  return n ?? null;
}

export type ParsedTemplate = { rows: TemplateRow[]; skipped: { id: string; reason: string }[] };

/** Разбор ответа single_matrix. Строки с неполными данными пропускаются и попадают в skipped. */
export function parseTemplate(json: unknown): ParsedTemplate {
  const campuses = (json as { campuses?: unknown } | null)?.campuses;
  if (!campuses || typeof campuses !== "object") throw new Error("В ответе Schedule нет поля campuses");

  const rows: TemplateRow[] = [];
  const skipped: { id: string; reason: string }[] = [];
  const seen = new Set<string>();

  for (const list of Object.values(campuses as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    for (const r of list as Record<string, unknown>[]) {
      const id = String(r?.id ?? "").trim();
      const weekDay = parseWeekDayName(r?.week_day);
      const time = String(r?.pair_number ?? "").trim().match(/^(\d{1,2}):(\d{2})/);
      const group = String(r?.group ?? "").trim();
      const discipline = String(r?.discipline ?? "").replace(/\s+/g, " ").trim();
      if (!id || !weekDay || !time || !group || !discipline) {
        skipped.push({ id: id || "?", reason: "неполная запись" });
        continue;
      }
      if (seen.has(id)) {
        skipped.push({ id, reason: "повтор id" });
        continue;
      }
      seen.add(id);
      rows.push({
        id,
        discipline,
        lector: String(r?.lector ?? "").trim(),
        lessonType: String(r?.lesson_type ?? "").trim().toLowerCase(),
        classroom: String(r?.classroom ?? "").trim(),
        group,
        weekDay,
        startTime: `${time[1].padStart(2, "0")}:${time[2]}`,
      });
    }
  }
  return { rows, skipped };
}

/** Занятие конкретной даты, полученное из строки шаблона. */
export type DatedSession = { key: string; date: string; start: Date; end: Date; row: TemplateRow };

/** Раскладывает недельный шаблон по датам [fromIso, toIso]. Ключ занятия: «id строки@дата». */
export function expandTemplate(rows: TemplateRow[], fromIso: string, toIso: string, lessonMinutes: number): DatedSession[] {
  const byWeekday = new Map<number, TemplateRow[]>();
  for (const r of rows) {
    const list = byWeekday.get(r.weekDay) ?? [];
    list.push(r);
    byWeekday.set(r.weekDay, list);
  }
  const out: DatedSession[] = [];
  for (const date of datesBetween(fromIso, toIso)) {
    for (const row of byWeekday.get(isoWeekday(date)) ?? []) {
      const start = bishkekInstant(date, row.startTime);
      out.push({ key: `${row.id}@${date}`, date, start, end: new Date(start.getTime() + lessonMinutes * 60 * 1000), row });
    }
  }
  return out;
}

/** Занятие после сопоставления с Гауди. */
export type ResolvedSession = {
  key: string;
  start: Date;
  end: Date;
  teacherId: string;
  groupId: string;
  disciplineId: string;
  semesterId: string;
  classroom: string | null;
  lessonType: string | null;
};

export type ExistingSession = {
  id: string;
  key: string;
  start: Date;
  end: Date;
  openedAt: Date | null;
  isActive: boolean;
  hasMarks: boolean;
  teacherId: string;
  groupId: string;
  disciplineId: string;
  semesterId: string | null;
  classroom: string | null;
  lessonType: string | null;
};

export type SessionPlan = {
  create: ResolvedSession[];
  update: { id: string; data: ResolvedSession; revive: boolean }[];
  remove: string[];
  /** Прошедшие, открытые или с отметками занятия: не трогаем. */
  frozen: number;
  /** Лишние занятия, которые нельзя убрать, потому что по ним уже есть отметки или оценки. */
  keptWithMarks: number;
};

function isFrozen(e: ExistingSession, now: Date): boolean {
  return e.start.getTime() <= now.getTime() || e.openedAt !== null || e.hasMarks;
}

function differs(e: ExistingSession, d: ResolvedSession): boolean {
  return (
    e.teacherId !== d.teacherId ||
    e.groupId !== d.groupId ||
    e.disciplineId !== d.disciplineId ||
    e.semesterId !== d.semesterId ||
    e.classroom !== d.classroom ||
    e.lessonType !== d.lessonType ||
    e.start.getTime() !== d.start.getTime() ||
    e.end.getTime() !== d.end.getTime()
  );
}

/**
 * Сравнивает желаемое расписание с тем, что уже есть в базе.
 * Прошедшие занятия, открытые журналы и занятия с отметками или оценками никогда не меняются и не удаляются.
 */
export function planSessions(desired: ResolvedSession[], existing: ExistingSession[], now: Date): SessionPlan {
  const byKey = new Map(existing.map((e) => [e.key, e]));
  const wanted = new Set(desired.map((d) => d.key));
  const plan: SessionPlan = { create: [], update: [], remove: [], frozen: 0, keptWithMarks: 0 };

  for (const d of desired) {
    const e = byKey.get(d.key);
    if (!e) {
      plan.create.push(d);
    } else if (isFrozen(e, now)) {
      plan.frozen += 1;
    } else if (!e.isActive || differs(e, d)) {
      plan.update.push({ id: e.id, data: d, revive: !e.isActive });
    }
  }
  for (const e of existing) {
    if (wanted.has(e.key) || !e.isActive) continue;
    if (isFrozen(e, now)) {
      if (e.hasMarks && e.start.getTime() > now.getTime()) plan.keptWithMarks += 1;
      continue;
    }
    plan.remove.push(e.id);
  }
  return plan;
}

