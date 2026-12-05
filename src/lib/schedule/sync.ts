import { prisma } from "@/lib/prisma";
import { bishkekDateOf } from "@/lib/schedule/dates";
import { fetchTemplate } from "@/lib/schedule/client";
import {
  isPlaceholderLector,
  matchTeacher,
  normalizeDisciplineName,
  normalizeGroupName,
  normalizeName,
} from "@/lib/schedule/names";
import {
  expandTemplate,
  planSessions,
  type ExistingSession,
  type ResolvedSession,
  type TemplateRow,
} from "@/lib/schedule/plan";

/** Источник занятий, созданных из недельного шаблона Schedule. */
export const MATRIX_SOURCE = "SCHEDULE_MATRIX";

type Unmatched = { name: string; lessons: number };
type Ambiguous = { name: string; lessons: number; candidates: string[] };

export type ScheduleSyncSummary = {
  ok: boolean;
  message: string | null;
  templateRows: number;
  skippedRows: number;
  withoutLector: number;
  created: number;
  updated: number;
  revived: number;
  removed: number;
  frozen: number;
  keptWithMarks: number;
  unmatchedTeachers: Unmatched[];
  ambiguousTeachers: Ambiguous[];
  unmatchedGroups: Unmatched[];
  warnings: string[];
  window: { from: string; to: string } | null;
  startedAt: string;
  finishedAt: string;
};

let syncRunning = false;

function lessonMinutes(): number {
  const n = Number(process.env.SCHEDULE_LESSON_MINUTES ?? 80);
  return Number.isFinite(n) && n >= 20 && n <= 240 ? Math.round(n) : 80;
}

function chunks<T>(items: T[], size = 500): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function countBy(rows: TemplateRow[], key: (r: TemplateRow) => string): Map<string, { name: string; lessons: number }> {
  const m = new Map<string, { name: string; lessons: number }>();
  for (const r of rows) {
    const k = key(r);
    const cur = m.get(k);
    if (cur) cur.lessons += 1;
    else m.set(k, { name: k, lessons: 1 });
  }
  return m;
}

/**
 * Загрузка расписания из Schedule и раскладка недельного шаблона по датам открытых семестров.
 * Расписание берётся целиком; ничего не удаляется, если Schedule недоступно или вернуло пустой ответ.
 */
export async function syncScheduleFromMatrix(): Promise<ScheduleSyncSummary> {
  const startedAt = new Date();
  const summary: ScheduleSyncSummary = {
    ok: false,
    message: null,
    templateRows: 0,
    skippedRows: 0,
    withoutLector: 0,
    created: 0,
    updated: 0,
    revived: 0,
    removed: 0,
    frozen: 0,
    keptWithMarks: 0,
    unmatchedTeachers: [],
    ambiguousTeachers: [],
    unmatchedGroups: [],
    warnings: [],
    window: null,
    startedAt: startedAt.toISOString(),
    finishedAt: startedAt.toISOString(),
  };
  if (syncRunning) {
    summary.message = "Загрузка расписания уже выполняется";
    return summary;
  }
  syncRunning = true;

  try {
    const template = await fetchTemplate();
    summary.templateRows = template.rows.length;
    summary.skippedRows = template.skipped.length;
    if (template.rows.length === 0) throw new Error("Schedule вернул пустое расписание, изменения не применены");

    const semesters = await prisma.semester.findMany({
      orderBy: { startDate: "desc" },
      select: { id: true, startDate: true, endDate: true, isLocked: true },
    });
    const open = semesters.filter((s) => !s.isLocked);
    if (open.length === 0) {
      summary.ok = true;
      summary.message = "Нет открытого семестра: занятия не создаются. Создайте семестр в разделе «Управление семестром».";
      return summary;
    }

    // Период: от начала самого раннего открытого семестра (или SCHEDULE_FROM_DATE) до конца самого позднего.
    let from = bishkekDateOf(new Date(Math.min(...open.map((s) => s.startDate.getTime()))));
    const to = bishkekDateOf(new Date(Math.max(...open.map((s) => s.endDate.getTime()))));
    const fromEnv = process.env.SCHEDULE_FROM_DATE?.trim();
    if (fromEnv && /^\d{4}-\d{2}-\d{2}$/.test(fromEnv) && fromEnv > from) from = fromEnv;
    summary.window = { from, to };

    // Преподаватели, группы, дисциплины.
    const [teachers, groups, aliases, disciplines] = await Promise.all([
      prisma.teacher.findMany({ where: { isActive: true, deletedAt: null }, select: { id: true, name: true } }),
      prisma.group.findMany({ where: { isActive: true, deletedAt: null }, select: { id: true, name: true } }),
      prisma.scheduleNameAlias.findMany(),
      prisma.discipline.findMany({ where: { deletedAt: null }, select: { id: true, name: true, isActive: true } }),
    ]);

    const teacherAlias = new Map(aliases.filter((a) => a.kind === "TEACHER").map((a) => [normalizeName(a.scheduleName), a.targetId]));
    const groupAlias = new Map(aliases.filter((a) => a.kind === "GROUP").map((a) => [normalizeGroupName(a.scheduleName), a.targetId]));
    const teacherIds = new Set(teachers.map((t) => t.id));
    const groupIds = new Set(groups.map((g) => g.id));

    const groupByName = new Map<string, string | null>();
    for (const g of groups) {
      const k = normalizeGroupName(g.name);
      groupByName.set(k, groupByName.has(k) ? null : g.id); // два одинаковых названия: не угадываем
    }

    const teacherResolved = new Map<string, string | null>();
    const ambiguous = new Map<string, Ambiguous>();
    const lectorStats = countBy(template.rows, (r) => r.lector);
    for (const [lector, stat] of lectorStats) {
      if (isPlaceholderLector(lector)) {
        teacherResolved.set(lector, null);
        continue;
      }
      const aliasId = teacherAlias.get(normalizeName(lector));
      if (aliasId && teacherIds.has(aliasId)) {
        teacherResolved.set(lector, aliasId);
        continue;
      }
      const m = matchTeacher(lector, teachers);
      if (m.kind === "ok") teacherResolved.set(lector, m.id);
      else {
        teacherResolved.set(lector, null);
        if (m.kind === "ambiguous") {
          ambiguous.set(lector, { name: lector, lessons: stat.lessons, candidates: m.ids.map((id) => teachers.find((t) => t.id === id)?.name ?? id) });
        } else {
          summary.unmatchedTeachers.push({ name: lector, lessons: stat.lessons });
        }
      }
    }
    summary.ambiguousTeachers = [...ambiguous.values()];

    const groupResolved = new Map<string, string | null>();
    for (const [gname, stat] of countBy(template.rows, (r) => r.group)) {
      const aliasId = groupAlias.get(normalizeGroupName(gname));
      const id = aliasId && groupIds.has(aliasId) ? aliasId : groupByName.get(normalizeGroupName(gname)) ?? null;
      groupResolved.set(gname, id);
      if (!id) summary.unmatchedGroups.push({ name: gname, lessons: stat.lessons });
    }

    const disciplineByName = new Map<string, string>();
    for (const d of [...disciplines].sort((a, b) => Number(b.isActive) - Number(a.isActive))) {
      const k = normalizeDisciplineName(d.name);
      if (!disciplineByName.has(k)) disciplineByName.set(k, d.id);
    }
    const disciplineResolved = new Map<string, string>();
    for (const r of template.rows) {
      const k = normalizeDisciplineName(r.discipline);
      let id = disciplineByName.get(k);
      if (!id) {
        const created = await prisma.discipline.create({ data: { name: r.discipline }, select: { id: true } });
        id = created.id;
        disciplineByName.set(k, id);
      }
      disciplineResolved.set(r.discipline, id);
    }

    summary.withoutLector = template.rows.filter((r) => isPlaceholderLector(r.lector)).length;
    const usable = template.rows.filter((r) => teacherResolved.get(r.lector) && groupResolved.get(r.group));

    // Раскладка по датам и семестрам (правило то же, что в пересчёте семестров).
    const desired: ResolvedSession[] = [];
    for (const d of expandTemplate(usable, from, to, lessonMinutes())) {
      const sem = semesters.find((s) => s.startDate <= d.start && s.endDate >= d.start);
      if (!sem || sem.isLocked) continue;
      desired.push({
        key: d.key,
        start: d.start,
        end: d.end,
        teacherId: teacherResolved.get(d.row.lector)!,
        groupId: groupResolved.get(d.row.group)!,
        disciplineId: disciplineResolved.get(d.row.discipline)!,
        semesterId: sem.id,
        classroom: d.row.classroom || null,
        lessonType: d.row.lessonType || null,
      });
    }

    // Что уже есть в базе.
    const now = new Date();
    const rows = await prisma.classSession.findMany({
      where: { source: MATRIX_SOURCE },
      select: {
        id: true,
        scheduleExternalId: true,
        startTime: true,
        endTime: true,
        openedAt: true,
        isActive: true,
        teacherId: true,
        groupId: true,
        disciplineId: true,
        semesterId: true,
        classroom: true,
        lessonType: true,
      },
    });
    const candidateIds = rows.filter((r) => r.startTime > now && r.openedAt === null).map((r) => r.id);
    const marked = new Set<string>();
    for (const part of chunks(candidateIds, 1000)) {
      const [att, scores] = await Promise.all([
        prisma.attendance.findMany({
          where: { classSessionId: { in: part }, isActive: true, deletedAt: null, OR: [{ statusV2: { not: null } }, { status: { not: null } }] },
          select: { classSessionId: true },
          distinct: ["classSessionId"],
        }),
        prisma.lessonScore.findMany({ where: { classSessionId: { in: part } }, select: { classSessionId: true }, distinct: ["classSessionId"] }),
      ]);
      att.forEach((a) => marked.add(a.classSessionId));
      scores.forEach((s) => marked.add(s.classSessionId));
    }
    const existing: ExistingSession[] = rows.map((r) => ({
      id: r.id,
      key: r.scheduleExternalId,
      start: r.startTime,
      end: r.endTime,
      openedAt: r.openedAt,
      isActive: r.isActive,
      hasMarks: marked.has(r.id),
      teacherId: r.teacherId,
      groupId: r.groupId,
      disciplineId: r.disciplineId,
      semesterId: r.semesterId,
      classroom: r.classroom,
      lessonType: r.lessonType,
    }));

    const plan = planSessions(desired, existing, now);
    summary.frozen = plan.frozen;
    summary.keptWithMarks = plan.keptWithMarks;

    // Защита от сбоев: не убираем сразу очень много будущих занятий.
    const futureActive = existing.filter((e) => e.isActive && e.start > now && e.openedAt === null && !e.hasMarks).length;
    let toRemove = plan.remove;
    if (toRemove.length > Math.max(20, Math.floor(futureActive * 0.5))) {
      summary.warnings.push(`Из расписания пропало ${toRemove.length} из ${futureActive} будущих занятий. Это похоже на сбой, удаление пропущено. Проверьте сопоставление имён.`);
      toRemove = [];
    }

    // Занятия, которые закончились давно (создаются при запуске в середине семестра), сразу помечаются закрытыми.
    const closedBefore = now.getTime() - 15 * 60 * 1000;
    for (const part of chunks(plan.create)) {
      const res = await prisma.classSession.createMany({
        data: part.map((d) => ({
          source: MATRIX_SOURCE,
          scheduleExternalId: d.key,
          disciplineId: d.disciplineId,
          groupId: d.groupId,
          teacherId: d.teacherId,
          semesterId: d.semesterId,
          outOfSemester: false,
          semesterResolutionStatus: "IN_SEMESTER",
          startTime: d.start,
          endTime: d.end,
          classroom: d.classroom,
          lessonType: d.lessonType,
          status: d.end.getTime() < closedBefore ? "auto_closed" : "scheduled",
          statusV2: d.end.getTime() < closedBefore ? "auto_closed" : "scheduled",
        })),
        skipDuplicates: true,
      });
      summary.created += res.count;
    }
    for (const u of plan.update) {
      await prisma.classSession.update({
        where: { id: u.id },
        data: {
          disciplineId: u.data.disciplineId,
          groupId: u.data.groupId,
          teacherId: u.data.teacherId,
          semesterId: u.data.semesterId,
          outOfSemester: false,
          semesterResolutionStatus: "IN_SEMESTER",
          startTime: u.data.start,
          endTime: u.data.end,
          classroom: u.data.classroom,
          lessonType: u.data.lessonType,
          isActive: true,
          deletedAt: null,
        },
        select: { id: true },
      });
      if (u.revive) summary.revived += 1;
      else summary.updated += 1;
    }
    for (const part of chunks(toRemove)) {
      const res = await prisma.classSession.updateMany({ where: { id: { in: part } }, data: { isActive: false, deletedAt: new Date() } });
      summary.removed += res.count;
    }

    if (summary.unmatchedTeachers.length + summary.ambiguousTeachers.length + summary.unmatchedGroups.length > 0) {
      summary.warnings.push("Часть занятий не загружена: не удалось сопоставить преподавателей или группы. См. раздел «Расписание» у администратора.");
    }
    summary.ok = true;
  } catch (e) {
    summary.message = e instanceof Error ? e.message : String(e);
  } finally {
    syncRunning = false;
    summary.finishedAt = new Date().toISOString();
    try {
      await prisma.integrationLog.create({
        data: {
          provider: "schedule",
          status: summary.ok ? "success" : "error",
          details: JSON.parse(
            JSON.stringify({
              ...summary,
              unmatchedTeachers: summary.unmatchedTeachers.slice(0, 200),
              ambiguousTeachers: summary.ambiguousTeachers.slice(0, 200),
              unmatchedGroups: summary.unmatchedGroups.slice(0, 200),
            }),
          ),
        },
        select: { id: true },
      });
    } catch (logError) {
      console.error("[schedule] не удалось записать журнал", logError);
    }
  }
  return summary;
}
