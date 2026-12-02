import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { prisma } from "@/lib/prisma";
import { verifySessionToken } from "@/lib/auth/session";
import { getActiveRoles } from "@/lib/auth/roles";

export type AppRole = "TEACHER" | "CURATOR" | "ACADEMIC_OFFICE" | "ADMIN" | "PROGRAM_HEAD" | "STUDENT";

export type CurrentUser = {
  id: string;
  role: AppRole;
};

export async function getCurrentUser(): Promise<CurrentUser> {
  const token = cookies().get("ejp_session")?.value ?? null;
  if (!token) throw new Error("UNAUTHORIZED");

  const payload = await verifySessionToken(token);
  if (!payload) throw new Error("UNAUTHORIZED");

  const user = await prisma.appUser.findFirst({
    where: { id: payload.sub, isActive: true, deletedAt: null },
    select: { id: true, role: true },
  });
  if (!user) throw new Error("UNAUTHORIZED");

  // Активная роль берётся из сессии, если она всё ещё назначена пользователю. Иначе - роль по умолчанию.
  const roles = await getActiveRoles(user.id, user.role);
  if (roles.length === 0) throw new Error("UNAUTHORIZED");
  const role = roles.includes(payload.role) ? payload.role : roles[0];

  return { id: user.id, role: role as AppRole };
}

export async function getCurrentUserOrRedirect(to: string = "/login"): Promise<CurrentUser> {
  try {
    return await getCurrentUser();
  } catch {
    redirect(to);
  }
}

