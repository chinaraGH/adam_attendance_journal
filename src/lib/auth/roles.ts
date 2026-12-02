import { prisma } from "@/lib/prisma";

/** От старшей роли к младшей: по этому порядку выбирается роль по умолчанию при входе. */
export const ROLE_PRIORITY = ["ADMIN", "ACADEMIC_OFFICE", "PROGRAM_HEAD", "CURATOR", "TEACHER", "STUDENT"] as const;

/** Роли, которые приходят из Гауди (преподаватель; студент определяется по realm). Остальные назначаются в самой ЭЖП. */
export const GAUDI_ROLES = ["TEACHER"] as const;

/** Роли, которые назначает администратор ЭЖП. */
export const MANUAL_ROLES = ["ADMIN", "ACADEMIC_OFFICE", "PROGRAM_HEAD", "CURATOR"] as const;

export const NO_ROLE = "NONE";

export function sortRoles(roles: string[]): string[] {
  const known = ROLE_PRIORITY as readonly string[];
  const uniq = Array.from(new Set(roles));
  return uniq.sort((a, b) => {
    const ia = known.indexOf(a);
    const ib = known.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
}

export function pickPrimaryRole(roles: string[]): string | null {
  return sortRoles(roles)[0] ?? null;
}

/**
 * Все роли пользователя. Если у него есть записи в user_roles (синхронизированные пользователи Гауди),
 * они главные. Иначе (демо-пользователи) используется поле users.role.
 */
export async function getActiveRoles(userId: string, fallbackRole?: string | null): Promise<string[]> {
  const rows = await prisma.userRole.findMany({
    where: { userId, isActive: true, deletedAt: null },
    select: { roleCode: true },
  });
  if (rows.length > 0) return sortRoles(rows.map((r) => r.roleCode));
  if (fallbackRole && fallbackRole !== NO_ROLE) return [fallbackRole];
  return [];
}

/** Обновляет users.role (роль по умолчанию) по записям user_roles. */
export async function recomputePrimaryRole(userId: string): Promise<string> {
  const rows = await prisma.userRole.findMany({
    where: { userId, isActive: true, deletedAt: null },
    select: { roleCode: true },
  });
  const primary = pickPrimaryRole(rows.map((r) => r.roleCode)) ?? NO_ROLE;
  await prisma.appUser.updateMany({ where: { id: userId, NOT: { role: primary } }, data: { role: primary } });
  return primary;
}
