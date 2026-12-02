import { prisma } from "@/lib/prisma";
import { recomputePrimaryRole, getActiveRoles, GAUDI_ROLES, NO_ROLE } from "@/lib/auth/roles";
import {
  GaudiUnavailableError,
  getStaff,
  getStudent,
  listGroups,
  listStaff,
  listStudents,
  type GaudiGroup,
  type GaudiStaff,
  type GaudiStudent,
} from "@/lib/gaudi/client";

export type SyncSummary = {
  ok: boolean;
  groups: { added: number; updated: number };
  students: { added: number; updated: number };
  staff: { added: number; updated: number };
  errors: string[];
  startedAt: string;
  finishedAt: string;
};

function emptyCounts() {
  return { added: 0, updated: 0 };
}

/** Группы: создаём новые, обновляем название и признак активности. Привязку к направлению не трогаем. */
export async function applyGroups(rows: Array<Pick<GaudiGroup, "id" | "name" | "isActive">>) {
  const counts = emptyCounts();
  if (rows.length === 0) return counts;
  const ids = rows.map((g) => String(g.id));
  const existing = await prisma.group.findMany({
    where: { gaudiId: { in: ids } },
    select: { id: true, gaudiId: true, name: true, isActive: true, deletedAt: true },
  });
  const byGaudi = new Map(existing.map((g) => [g.gaudiId, g]));

  const toCreate = rows.filter((g) => !byGaudi.has(String(g.id)));
  if (toCreate.length > 0) {
    await prisma.group.createMany({
      data: toCreate.map((g) => ({ gaudiId: String(g.id), name: g.name, isActive: g.isActive !== false })),
      skipDuplicates: true,
    });
    counts.added += toCreate.length;
  }
  for (const g of rows) {
    const cur = byGaudi.get(String(g.id));
    if (!cur) continue;
    const isActive = g.isActive !== false;
    if (cur.name !== g.name || cur.isActive !== isActive || cur.deletedAt) {
      await prisma.group.update({ where: { id: cur.id }, data: { name: g.name, isActive, deletedAt: null } });
      counts.updated += 1;
    }
  }
  return counts;
}

/** Студенты: Student.id = AppUser.id = S_<ID> (так устроен вход студента). */
export async function applyStudents(rows: GaudiStudent[]) {
  const counts = emptyCounts();
  const errors: string[] = [];
  if (rows.length === 0) return { counts, errors };

  // Группы, которых ещё нет (например, при входе до первой синхронизации), создаём по данным студента.
  const groupRows = new Map<string, GaudiGroup>();
  for (const s of rows) {
    if (s.groupId == null) continue;
    groupRows.set(String(s.groupId), { id: s.groupId, name: s.groupName ?? `Группа ${s.groupId}`, isActive: true });
  }
  const knownGroups = await prisma.group.findMany({
    where: { gaudiId: { in: Array.from(groupRows.keys()) } },
    select: { id: true, gaudiId: true },
  });
  const known = new Set(knownGroups.map((g) => g.gaudiId));
  const missing = Array.from(groupRows.entries()).filter(([k]) => !known.has(k)).map(([, g]) => g);
  if (missing.length > 0) await applyGroups(missing);
  const groups = await prisma.group.findMany({
    where: { gaudiId: { in: Array.from(groupRows.keys()) } },
    select: { id: true, gaudiId: true },
  });
  const groupIdByGaudi = new Map(groups.map((g) => [g.gaudiId, g.id]));

  const ids = rows.map((s) => s.id);
  const existingStudents = await prisma.student.findMany({
    where: { gaudiId: { in: ids } },
    select: { id: true, gaudiId: true, name: true, groupId: true, isActive: true, deletedAt: true },
  });
  const studentByGaudi = new Map(existingStudents.map((s) => [s.gaudiId, s]));
  const existingUsers = await prisma.appUser.findMany({
    where: { id: { in: ids } },
    select: { id: true, role: true, isActive: true, deletedAt: true, displayName: true },
  });
  const userById = new Map(existingUsers.map((u) => [u.id, u]));

  const newStudents: Array<{ id: string; gaudiId: string; name: string; groupId: string; isActive: boolean }> = [];
  const newUsers: Array<{ id: string; role: string; isActive: boolean; displayName: string }> = [];

  for (const s of rows) {
    const groupId = groupIdByGaudi.get(String(s.groupId));
    if (!groupId || !s.id || !s.fullName) {
      errors.push(`Студент ${s.id ?? "?"}: нет группы или имени`);
      continue;
    }
    const isActive = s.isActive !== false;
    const cur = studentByGaudi.get(s.id);
    if (!cur) {
      newStudents.push({ id: s.id, gaudiId: s.id, name: s.fullName, groupId, isActive });
    } else if (cur.name !== s.fullName || cur.groupId !== groupId || cur.isActive !== isActive || cur.deletedAt) {
      await prisma.student.update({
        where: { id: cur.id },
        data: { name: s.fullName, groupId, isActive, deletedAt: null },
      });
      counts.updated += 1;
    }
    const user = userById.get(s.id);
    if (!user) {
      newUsers.push({ id: s.id, role: "STUDENT", isActive, displayName: s.fullName });
    } else if (user.isActive !== isActive || user.deletedAt || user.displayName !== s.fullName) {
      await prisma.appUser.update({ where: { id: s.id }, data: { isActive, deletedAt: null, displayName: s.fullName } });
    }
  }
  if (newUsers.length > 0) await prisma.appUser.createMany({ data: newUsers, skipDuplicates: true });
  if (newStudents.length > 0) {
    await prisma.student.createMany({ data: newStudents, skipDuplicates: true });
    counts.added += newStudents.length;
  }
  return { counts, errors };
}

/** Сотрудники: AppUser.id = Teacher.id = T_<ID>; роли TEACHER и CURATOR берём из Гауди. */
export async function applyStaff(rows: GaudiStaff[]) {
  const counts = emptyCounts();
  const errors: string[] = [];

  for (const t of rows) {
    if (!t.id || !t.fullName) {
      errors.push(`Сотрудник ${t.id ?? "?"}: нет имени`);
      continue;
    }
    try {
      const isActive = t.isActive !== false;
      const existing = await prisma.appUser.findUnique({ where: { id: t.id }, select: { id: true } });
      if (existing) {
        await prisma.appUser.update({ where: { id: t.id }, data: { isActive, deletedAt: null, displayName: t.fullName } });
        counts.updated += 1;
      } else {
        await prisma.appUser.create({ data: { id: t.id, role: NO_ROLE, isActive, displayName: t.fullName } });
        counts.added += 1;
      }

      const gaudiRoles = (Array.isArray(t.roles) ? t.roles : [])
        .map((r) => String(r).trim().toUpperCase())
        .filter((r): r is (typeof GAUDI_ROLES)[number] => (GAUDI_ROLES as readonly string[]).includes(r));

      // Роли из Гауди: добавляем новые, снимаем пропавшие.
      for (const roleCode of gaudiRoles) {
        await prisma.userRole.upsert({
          where: { userId_roleCode_source: { userId: t.id, roleCode, source: "gaudi" } },
          create: { userId: t.id, roleCode, source: "gaudi", isActive: true },
          update: { isActive: true, deletedAt: null },
        });
      }
      await prisma.userRole.updateMany({
        where: { userId: t.id, source: "gaudi", isActive: true, roleCode: { notIn: gaudiRoles } },
        data: { isActive: false, deletedAt: new Date() },
      });

      // Преподаватель
      if (gaudiRoles.includes("TEACHER")) {
        await prisma.teacher.upsert({
          where: { id: t.id },
          create: { id: t.id, gaudiId: t.id, name: t.fullName, isActive },
          update: { name: t.fullName, isActive, deletedAt: null },
        });
      } else {
        await prisma.teacher.updateMany({ where: { id: t.id }, data: { name: t.fullName } });
      }

      // Группы куратора
      const curated = gaudiRoles.includes("CURATOR") ? (t.curatedGroupIds ?? []).map(String) : [];
      const groups = curated.length
        ? await prisma.group.findMany({ where: { gaudiId: { in: curated } }, select: { id: true } })
        : [];
      for (const g of groups) {
        await prisma.userGroupCurator.upsert({
          where: { userId_groupId: { userId: t.id, groupId: g.id } },
          create: { userId: t.id, groupId: g.id, isActive: true },
          update: { isActive: true, deletedAt: null },
        });
      }
      await prisma.userGroupCurator.updateMany({
        where: { userId: t.id, isActive: true, groupId: { notIn: groups.map((g) => g.id) } },
        data: { isActive: false, deletedAt: new Date() },
      });

      await recomputePrimaryRole(t.id);
    } catch (e) {
      errors.push(`Сотрудник ${t.id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  await applyBootstrapAdmins();
  return { counts, errors };
}

/** Первые администраторы: Гауди-ID из BOOTSTRAP_ADMIN_IDS (через запятую, например T_101). */
export async function applyBootstrapAdmins() {
  const ids = (process.env.BOOTSTRAP_ADMIN_IDS ?? "")
    .split(/[,;\s]+/)
    .map((x) => x.trim())
    .filter(Boolean);

  for (const userId of ids) {
    const user = await prisma.appUser.findUnique({ where: { id: userId }, select: { id: true } });
    if (!user) continue;
    await prisma.userRole.upsert({
      where: { userId_roleCode_source: { userId, roleCode: "ADMIN", source: "bootstrap" } },
      create: { userId, roleCode: "ADMIN", source: "bootstrap", isActive: true },
      update: { isActive: true, deletedAt: null },
    });
    await recomputePrimaryRole(userId);
  }
  // Убрали из переменной, значит снимаем и роль.
  const stale = await prisma.userRole.findMany({
    where: { source: "bootstrap", isActive: true, userId: { notIn: ids } },
    select: { id: true, userId: true },
  });
  for (const row of stale) {
    await prisma.userRole.update({ where: { id: row.id }, data: { isActive: false, deletedAt: new Date() } });
    await recomputePrimaryRole(row.userId);
  }
}

let syncRunning = false;

/** Полная синхронизация: группы, студенты, сотрудники. Повторные запросы к Гауди делает клиент. */
export async function syncFromGaudi(): Promise<SyncSummary> {
  const startedAt = new Date();
  const errors: string[] = [];
  const summary: SyncSummary = {
    ok: false,
    groups: emptyCounts(),
    students: emptyCounts(),
    staff: emptyCounts(),
    errors,
    startedAt: startedAt.toISOString(),
    finishedAt: startedAt.toISOString(),
  };
  if (syncRunning) {
    errors.push("Синхронизация уже выполняется");
    return summary;
  }
  syncRunning = true;
  try {
    const [groups, students, staff] = [await listGroups(), await listStudents(), await listStaff()];
    summary.groups = await applyGroups(groups);
    const s = await applyStudents(students);
    summary.students = s.counts;
    errors.push(...s.errors);
    const t = await applyStaff(staff);
    summary.staff = t.counts;
    errors.push(...t.errors);
    summary.ok = errors.length === 0;
  } catch (e) {
    errors.push(e instanceof Error ? e.message : String(e));
  } finally {
    syncRunning = false;
    summary.finishedAt = new Date().toISOString();
    try {
      await prisma.integrationLog.create({
        data: {
          provider: "gaudi",
          status: summary.ok ? "success" : "error",
          details: JSON.parse(JSON.stringify({ ...summary, errors: errors.slice(0, 50) })),
        },
        select: { id: true },
      });
    } catch {
      // журнал не должен ронять синхронизацию
    }
  }
  return summary;
}

export type LoginResolution =
  | { ok: true; userId: string; roles: string[] }
  | { ok: false; reason: "NOT_FOUND" | "INACTIVE" | "NO_ROLE" | "API_UNAVAILABLE" };

/**
 * Проверка пользователя при входе: спрашиваем Гауди (404 или isActive:false - доступа нет),
 * обновляем локальные записи и возвращаем роли. Если Гауди недоступно, пускаем только известных активных пользователей.
 */
export async function resolveLogin(realm: "student" | "staff", numericId: string): Promise<LoginResolution> {
  const prefixed = `${realm === "student" ? "S_" : "T_"}${numericId}`;
  try {
    const fetchOne = realm === "student" ? getStudent : getStaff;
    // В API ID идут с префиксом; на случай, если путь принимает и голое число, пробуем оба варианта.
    let record = await fetchOne(prefixed);
    if (!record) record = await fetchOne(numericId);
    if (!record || record.id !== prefixed) return { ok: false, reason: "NOT_FOUND" };
    if (record.isActive === false) {
      await prisma.appUser.updateMany({ where: { id: prefixed }, data: { isActive: false } });
      return { ok: false, reason: "INACTIVE" };
    }
    if (realm === "student") {
      const r = await applyStudents([record as GaudiStudent]);
      if (r.errors.length > 0) return { ok: false, reason: "NOT_FOUND" };
    } else {
      await applyStaff([record as GaudiStaff]);
    }
  } catch (e) {
    if (!(e instanceof GaudiUnavailableError)) throw e;
    const local = await prisma.appUser.findFirst({
      where: { id: prefixed, isActive: true, deletedAt: null },
      select: { id: true },
    });
    if (!local) return { ok: false, reason: "API_UNAVAILABLE" };
  }
  const user = await prisma.appUser.findFirst({
    where: { id: prefixed, isActive: true, deletedAt: null },
    select: { id: true, role: true },
  });
  if (!user) return { ok: false, reason: "NOT_FOUND" };
  const roles = await getActiveRoles(user.id, user.role);
  if (roles.length === 0) return { ok: false, reason: "NO_ROLE" };
  return { ok: true, userId: user.id, roles };
}
