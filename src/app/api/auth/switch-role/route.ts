import { NextResponse } from "next/server";

import { sessionCookieOptions } from "@/lib/auth/config";
import { getCurrentUser } from "@/lib/auth/get-current-user";
import { getActiveRoles } from "@/lib/auth/roles";
import { getSessionCookieName, signSessionToken } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";
import { getDashboardPathForRole } from "@/lib/auth/role-routes";

export const dynamic = "force-dynamic";

/** Переключение роли у пользователя с несколькими ролями (например, преподаватель и куратор). */
export async function POST(request: Request) {
  let actor: Awaited<ReturnType<typeof getCurrentUser>>;
  try {
    actor = await getCurrentUser();
  } catch {
    return NextResponse.json({ ok: false, error: "UNAUTHORIZED" }, { status: 401 });
  }
  const body = (await request.json().catch(() => ({}))) as { role?: string };
  const user = await prisma.appUser.findFirst({ where: { id: actor.id }, select: { role: true } });
  const roles = await getActiveRoles(actor.id, user?.role);
  if (!body.role || !roles.includes(body.role)) {
    return NextResponse.json({ ok: false, error: "Эта роль вам не назначена." }, { status: 403 });
  }
  const token = await signSessionToken({ sub: actor.id, role: body.role });
  const res = NextResponse.json({ ok: true, redirectTo: getDashboardPathForRole(body.role as any) });
  res.cookies.set(getSessionCookieName(), token, sessionCookieOptions());
  return res;
}
