import { NextResponse, type NextRequest } from "next/server";

import { appBaseUrl } from "@/lib/auth/config";
import { endSessionUrl, isRealm } from "@/lib/auth/oidc";
import { getSessionCookieName } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

/** Выход: удаляет сессию ЭЖП. При OIDC_SSO_LOGOUT=true выходит и из Keycloak (адрес /login должен быть зарегистрирован у IT). */
export async function POST(request: NextRequest) {
  const base = appBaseUrl() ?? request.nextUrl.origin;
  const realm = request.cookies.get("ejp_realm")?.value;
  let target = `${base}/login`;
  if (process.env.OIDC_SSO_LOGOUT === "true" && isRealm(realm)) {
    target = (await endSessionUrl(realm)) ?? target;
  }
  const res = NextResponse.redirect(target, 303);
  res.cookies.set(getSessionCookieName(), "", { path: "/", maxAge: 0 });
  res.cookies.set("ejp_realm", "", { path: "/", maxAge: 0 });
  return res;
}
