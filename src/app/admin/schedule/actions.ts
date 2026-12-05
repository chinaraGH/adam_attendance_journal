"use server";

import { redirect } from "next/navigation";

import { getCurrentUserOrRedirect } from "@/lib/auth/get-current-user";
import { prisma } from "@/lib/prisma";
import { isScheduleConfigured } from "@/lib/schedule/client";
import { normalizeGroupName, normalizeName } from "@/lib/schedule/names";
import { syncScheduleFromMatrix } from "@/lib/schedule/sync";

async function requireAdmin() {
  const actor = await getCurrentUserOrRedirect();
  if (actor.role !== "ADMIN") redirect("/login");
  return actor;
}

function back(params: Record<string, string>) {
  const q = new URLSearchParams(params).toString();
  redirect(`/admin/schedule${q ? `?${q}` : ""}`);
}

async function audit(actorId: string, action: string, entityId: string, after: unknown) {
  await prisma.auditTrail.create({
    data: { actorType: "admin", actorId, action, entityType: "ScheduleNameAlias", entityId, beforeJson: null, afterJson: JSON.stringify(after) },
    select: { id: true },
  });
}

function summaryText(s: Awaited<ReturnType<typeof syncScheduleFromMatrix>>): string {
  if (!s.ok) return s.message ?? "Не удалось загрузить расписание";
  if (s.message) return s.message;
  return `Расписание загружено: создано ${s.created}, изменено ${s.updated + s.revived}, убрано ${s.removed}.`;
}

/** Загрузить расписание из Schedule прямо сейчас. */
export async function runScheduleSync() {
  await requireAdmin();
  if (!isScheduleConfigured()) back({ error: "Адрес Schedule не задан (переменная SCHEDULE_API_URL)." });
  const s = await syncScheduleFromMatrix();
  back(s.ok ? { ok: summaryText(s) } : { error: summaryText(s) });
}

/** Связать имя из Schedule с преподавателем или группой из Гауди и сразу перезагрузить расписание. */
export async function linkScheduleName(formData: FormData) {
  const actor = await requireAdmin();
  const kind = String(formData.get("kind") ?? "");
  const scheduleName = String(formData.get("scheduleName") ?? "").trim();
  const targetId = String(formData.get("targetId") ?? "").trim();
  if ((kind !== "TEACHER" && kind !== "GROUP") || !scheduleName) return;
  if (!targetId) back({ error: "Выберите, с кем связать." });

  const exists =
    kind === "TEACHER"
      ? await prisma.teacher.findFirst({ where: { id: targetId, isActive: true, deletedAt: null }, select: { id: true } })
      : await prisma.group.findFirst({ where: { id: targetId, isActive: true, deletedAt: null }, select: { id: true } });
  if (!exists) back({ error: "Выбранный человек или группа не найдены в Гауди." });

  const key = kind === "TEACHER" ? normalizeName(scheduleName) : normalizeGroupName(scheduleName);
  const alias = await prisma.scheduleNameAlias.upsert({
    where: { kind_scheduleName: { kind, scheduleName: key } },
    create: { kind, scheduleName: key, targetId },
    update: { targetId },
    select: { id: true },
  });
  await audit(actor.id, "schedule_name_linked", alias.id, { kind, scheduleName, targetId });

  const s = isScheduleConfigured() ? await syncScheduleFromMatrix() : null;
  back({ ok: s ? `Связь сохранена. ${summaryText(s)}` : "Связь сохранена." });
}

export async function removeScheduleAlias(formData: FormData) {
  const actor = await requireAdmin();
  const id = String(formData.get("id") ?? "");
  if (!id) return;
  const row = await prisma.scheduleNameAlias.findUnique({ where: { id }, select: { id: true, kind: true, scheduleName: true, targetId: true } });
  if (!row) return;
  await prisma.scheduleNameAlias.delete({ where: { id } });
  await audit(actor.id, "schedule_name_unlinked", id, row);
  back({ ok: "Связь убрана. Новое расписание применится при следующей загрузке." });
}
