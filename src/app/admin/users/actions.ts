"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getCurrentUserOrRedirect } from "@/lib/auth/get-current-user";
import { MANUAL_ROLES, recomputePrimaryRole } from "@/lib/auth/roles";
import { isGaudiConfigured } from "@/lib/gaudi/client";
import { syncFromGaudi } from "@/lib/gaudi/sync";
import { prisma } from "@/lib/prisma";

async function requireAdmin() {
  const actor = await getCurrentUserOrRedirect();
  if (actor.role !== "ADMIN") redirect("/login");
  return actor;
}

async function audit(actorId: string, action: string, entityType: string, entityId: string, after: unknown) {
  await prisma.auditTrail.create({
    data: { actorType: "admin", actorId, action, entityType, entityId, beforeJson: null, afterJson: JSON.stringify(after) },
    select: { id: true },
  });
}

function back(params: Record<string, string>) {
  const q = new URLSearchParams(params).toString();
  redirect(`/admin/users${q ? `?${q}` : ""}`);
}

/** Выдать или снять роль, которой нет в Гауди (Администратор, Учебная часть, Руководитель направления). */
export async function setManualRole(formData: FormData) {
  const actor = await requireAdmin();
  const userId = String(formData.get("userId") ?? "");
  const roleCode = String(formData.get("roleCode") ?? "");
  const enable = String(formData.get("enable") ?? "") === "1";
  const q = String(formData.get("q") ?? "");
  if (!userId || !(MANUAL_ROLES as readonly string[]).includes(roleCode)) return;

  const user = await prisma.appUser.findFirst({ where: { id: userId, deletedAt: null }, select: { id: true, role: true } });
  if (!user) return;

  if (!enable && roleCode === "ADMIN" && userId === actor.id) {
    back({ q, error: "Нельзя снять роль администратора у самого себя." });
  }

  // Если у пользователя ещё нет записей о ролях (демо-пользователь), сохраняем его текущую роль, чтобы она не пропала.
  const existingRows = await prisma.userRole.count({ where: { userId, isActive: true, deletedAt: null } });
  if (existingRows === 0 && user.role && user.role !== "NONE" && user.role !== roleCode) {
    await prisma.userRole.upsert({
      where: { userId_roleCode_source: { userId, roleCode: user.role, source: "manual" } },
      create: { userId, roleCode: user.role, source: "manual", isActive: true },
      update: { isActive: true, deletedAt: null },
    });
  }

  if (enable) {
    await prisma.userRole.upsert({
      where: { userId_roleCode_source: { userId, roleCode, source: "manual" } },
      create: { userId, roleCode, source: "manual", isActive: true },
      update: { isActive: true, deletedAt: null },
    });
  } else {
    await prisma.userRole.updateMany({
      where: { userId, roleCode, source: "manual", isActive: true },
      data: { isActive: false, deletedAt: new Date() },
    });
    if (roleCode === "PROGRAM_HEAD") {
      await prisma.userProgramHead.updateMany({
        where: { userId, isActive: true },
        data: { isActive: false, deletedAt: new Date() },
      });
    }
    if (roleCode === "CURATOR") {
      await prisma.userGroupCurator.updateMany({
        where: { userId, isActive: true },
        data: { isActive: false, deletedAt: new Date() },
      });
    }
  }
  await recomputePrimaryRole(userId);
  await audit(actor.id, enable ? "role_granted" : "role_revoked", "User", userId, { roleCode });
  revalidatePath("/admin/users");
  back({ q });
}

/** Назначить руководителя направления (роль выдаётся автоматически). */
export async function assignProgramHead(formData: FormData) {
  const actor = await requireAdmin();
  const userId = String(formData.get("userId") ?? "");
  const programId = String(formData.get("programId") ?? "");
  const q = String(formData.get("q") ?? "");
  if (!userId || !programId) return;

  const [user, program] = await Promise.all([
    prisma.appUser.findFirst({ where: { id: userId, deletedAt: null }, select: { id: true } }),
    prisma.program.findFirst({ where: { id: programId, deletedAt: null }, select: { id: true } }),
  ]);
  if (!user || !program) return;

  await prisma.userRole.upsert({
    where: { userId_roleCode_source: { userId, roleCode: "PROGRAM_HEAD", source: "manual" } },
    create: { userId, roleCode: "PROGRAM_HEAD", source: "manual", isActive: true },
    update: { isActive: true, deletedAt: null },
  });
  await prisma.userProgramHead.upsert({
    where: { userId_programId: { userId, programId } },
    create: { userId, programId, isActive: true },
    update: { isActive: true, deletedAt: null },
  });
  await recomputePrimaryRole(userId);
  await audit(actor.id, "program_head_assigned", "User", userId, { programId });
  revalidatePath("/admin/users");
  back({ q });
}

export async function removeProgramHead(formData: FormData) {
  const actor = await requireAdmin();
  const id = String(formData.get("id") ?? "");
  const q = String(formData.get("q") ?? "");
  if (!id) return;
  const link = await prisma.userProgramHead.findUnique({ where: { id }, select: { id: true, userId: true, programId: true } });
  if (!link) return;
  await prisma.userProgramHead.update({ where: { id }, data: { isActive: false, deletedAt: new Date() } });
  // Последнее направление снято: роль руководителя тоже снимаем.
  const left = await prisma.userProgramHead.count({ where: { userId: link.userId, isActive: true, deletedAt: null } });
  if (left === 0) {
    await prisma.userRole.updateMany({
      where: { userId: link.userId, roleCode: "PROGRAM_HEAD", source: "manual", isActive: true },
      data: { isActive: false, deletedAt: new Date() },
    });
    await recomputePrimaryRole(link.userId);
  }
  await audit(actor.id, "program_head_removed", "User", link.userId, { programId: link.programId });
  revalidatePath("/admin/users");
  back({ q });
}

/** Назначить куратора группы (роль куратора выдаётся автоматически; у одного человека может быть несколько групп). */
export async function assignCuratorGroup(formData: FormData) {
  const actor = await requireAdmin();
  const userId = String(formData.get("userId") ?? "");
  const groupId = String(formData.get("groupId") ?? "");
  const q = String(formData.get("q") ?? "");
  if (!userId || !groupId) return;

  const [user, group] = await Promise.all([
    prisma.appUser.findFirst({ where: { id: userId, deletedAt: null }, select: { id: true, role: true } }),
    prisma.group.findFirst({ where: { id: groupId, deletedAt: null }, select: { id: true } }),
  ]);
  if (!user || !group) return;

  // Демо-пользователю без записей о ролях сохраняем его прежнюю роль.
  const existingRows = await prisma.userRole.count({ where: { userId, isActive: true, deletedAt: null } });
  if (existingRows === 0 && user.role && user.role !== "NONE" && user.role !== "CURATOR") {
    await prisma.userRole.upsert({
      where: { userId_roleCode_source: { userId, roleCode: user.role, source: "manual" } },
      create: { userId, roleCode: user.role, source: "manual", isActive: true },
      update: { isActive: true, deletedAt: null },
    });
  }
  await prisma.userRole.upsert({
    where: { userId_roleCode_source: { userId, roleCode: "CURATOR", source: "manual" } },
    create: { userId, roleCode: "CURATOR", source: "manual", isActive: true },
    update: { isActive: true, deletedAt: null },
  });
  await prisma.userGroupCurator.upsert({
    where: { userId_groupId: { userId, groupId } },
    create: { userId, groupId, isActive: true },
    update: { isActive: true, deletedAt: null },
  });
  await recomputePrimaryRole(userId);
  await audit(actor.id, "curator_assigned", "User", userId, { groupId });
  revalidatePath("/admin/users");
  back({ q });
}

export async function removeCuratorGroup(formData: FormData) {
  const actor = await requireAdmin();
  const id = String(formData.get("id") ?? "");
  const q = String(formData.get("q") ?? "");
  if (!id) return;
  const link = await prisma.userGroupCurator.findUnique({ where: { id }, select: { id: true, userId: true, groupId: true } });
  if (!link) return;
  await prisma.userGroupCurator.update({ where: { id }, data: { isActive: false, deletedAt: new Date() } });
  // Последняя группа снята: роль куратора тоже снимаем.
  const left = await prisma.userGroupCurator.count({ where: { userId: link.userId, isActive: true, deletedAt: null } });
  if (left === 0) {
    await prisma.userRole.updateMany({
      where: { userId: link.userId, roleCode: "CURATOR", source: "manual", isActive: true },
      data: { isActive: false, deletedAt: new Date() },
    });
    await recomputePrimaryRole(link.userId);
  }
  await audit(actor.id, "curator_removed", "User", link.userId, { groupId: link.groupId });
  revalidatePath("/admin/users");
  back({ q });
}

/** Привязать группу из Гауди к направлению (Гауди направление группы не передаёт). */
export async function setGroupProgram(formData: FormData) {
  const actor = await requireAdmin();
  const groupId = String(formData.get("groupId") ?? "");
  const programId = String(formData.get("programId") ?? "");
  const q = String(formData.get("q") ?? "");
  if (!groupId) return;
  if (programId) {
    const program = await prisma.program.findFirst({ where: { id: programId, deletedAt: null }, select: { id: true } });
    if (!program) return;
  }
  await prisma.group.update({ where: { id: groupId }, data: { programId: programId || null } });
  await audit(actor.id, "group_program_set", "Group", groupId, { programId: programId || null });
  revalidatePath("/admin/users");
  back({ q });
}

export async function runGaudiSync() {
  const actor = await requireAdmin();
  if (!isGaudiConfigured()) back({ error: "GAUDI_API_URL и GAUDI_API_KEY не заданы в настройках сервера." });
  const res = await syncFromGaudi();
  await audit(actor.id, "gaudi_sync_manual", "Integration", "gaudi", {
    ok: res.ok,
    groups: res.groups,
    students: res.students,
    staff: res.staff,
    errors: res.errors.slice(0, 5),
  });
  revalidatePath("/admin/users");
  if (!res.ok) back({ error: `Синхронизация не завершена: ${res.errors[0] ?? "ошибка"}` });
  back({ ok: `Готово. Групп: +${res.groups.added}/~${res.groups.updated}, студентов: +${res.students.added}/~${res.students.updated}, сотрудников: +${res.staff.added}/~${res.staff.updated}` });
}
