"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { prisma } from "@/lib/prisma";
import { getSessionCookieName, signSessionToken } from "@/lib/auth/session";
import { getDashboardPathForRole } from "@/lib/auth/role-routes";
import { isTestLoginEnabled, sessionCookieOptions } from "@/lib/auth/config";
import { getActiveRoles } from "@/lib/auth/roles";

type LoginState = { ok: true } | { ok: false; error: string };

function getTestPassword(): string | null {
  const configured = process.env.TEST_PASSWORD;
  if (configured) return configured;
  // В продакшене пароль по умолчанию запрещён: без TEST_PASSWORD вход закрыт.
  return process.env.NODE_ENV === "production" ? null : "test";
}

export async function loginWithPassword(_prevState: LoginState, formData: FormData): Promise<LoginState> {
  if (!isTestLoginEnabled()) return { ok: false, error: "INVALID" };

  const login = formData.get("login");
  const password = formData.get("password");

  if (typeof login !== "string" || login.trim().length === 0) {
    return { ok: false, error: "INVALID" };
  }
  if (typeof password !== "string" || password.length === 0) {
    return { ok: false, error: "INVALID" };
  }

  if (password !== getTestPassword()) {
    return { ok: false, error: "INVALID" };
  }

  const user = await prisma.appUser.findFirst({
    where: { id: login.trim(), isActive: true, deletedAt: null },
    select: { id: true, role: true },
  });
  if (!user) return { ok: false, error: "INVALID" };

  const roles = await getActiveRoles(user.id, user.role);
  const role = roles[0] ?? user.role;
  const token = await signSessionToken({ sub: user.id, role });
  cookies().set(getSessionCookieName(), token, sessionCookieOptions());

  redirect(getDashboardPathForRole(role as any));
}

export async function logout() {
  cookies().set(getSessionCookieName(), "", { path: "/", maxAge: 0 });
  redirect("/login");
}

