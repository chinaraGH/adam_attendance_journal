import { NextResponse, type NextRequest } from "next/server";

import { appBaseUrl, cookieSecure, safeNextPath, sessionCookieOptions } from "@/lib/auth/config";
import { exchangeCodeForUsername, isRealm } from "@/lib/auth/oidc";
import { getSessionCookieName, signSessionToken, verifyFlowToken } from "@/lib/auth/session";
import { getDashboardPathForRole } from "@/lib/auth/role-routes";
import { resolveLogin } from "@/lib/gaudi/sync";

export const dynamic = "force-dynamic";

/** Возврат из Keycloak: меняем code на токены, проверяем пользователя в Гауди и открываем сессию. */
export async function GET(request: NextRequest) {
  const base = appBaseUrl();
  if (!base) return NextResponse.json({ ok: false, error: "APP_BASE_URL is not set" }, { status: 500 });
  const fail = (code: string) => {
    const res = NextResponse.redirect(new URL(`/login?error=${code}`, base));
    res.cookies.set("ejp_oidc", "", { path: "/api/auth", maxAge: 0 });
    return res;
  };

  const params = request.nextUrl.searchParams;
  if (params.get("error")) return fail("oidc_denied");

  const code = params.get("code");
  const state = params.get("state");
  const flowCookie = request.cookies.get("ejp_oidc")?.value;
  if (!code || !state || !flowCookie) return fail("oidc_failed");

  const flow = await verifyFlowToken(flowCookie);
  if (!flow || flow.state !== state || !isRealm(flow.realm)) return fail("oidc_failed");

  try {
    const gaudiId = await exchangeCodeForUsername({
      realm: flow.realm,
      code,
      verifier: flow.verifier,
      nonce: flow.nonce,
    });
    const login = await resolveLogin(flow.realm, gaudiId);
    if (!login.ok) {
      return fail(
        login.reason === "API_UNAVAILABLE"
          ? "gaudi_unavailable"
          : login.reason === "NO_ROLE"
            ? "no_role"
            : "no_access",
      );
    }

    const role = login.roles[0];
    const token = await signSessionToken({ sub: login.userId, role });
    const target = safeNextPath(flow.next) ?? getDashboardPathForRole(role as any);
    const res = NextResponse.redirect(new URL(target, base));
    res.cookies.set(getSessionCookieName(), token, sessionCookieOptions());
    res.cookies.set("ejp_realm", flow.realm, { httpOnly: true, sameSite: "lax", secure: cookieSecure(), path: "/", maxAge: 60 * 60 * 24 * 7 });
    res.cookies.set("ejp_oidc", "", { path: "/api/auth", maxAge: 0 });
    return res;
  } catch (e) {
    console.error("[oidc] callback failed", e);
    return fail("oidc_failed");
  }
}
