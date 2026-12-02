import { NextResponse, type NextRequest } from "next/server";

import { appBaseUrl, cookieSecure, isOidcConfigured, safeNextPath } from "@/lib/auth/config";
import { buildAuthorizationUrl, isRealm, newPkce, randomToken } from "@/lib/auth/oidc";
import { signFlowToken } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

/** Начало входа: перенаправляет на страницу входа Keycloak выбранного realm (student или staff). */
export async function GET(request: NextRequest) {
  const base = appBaseUrl();
  const realm = request.nextUrl.searchParams.get("realm");
  if (!base || !isOidcConfigured() || !isRealm(realm)) {
    return NextResponse.redirect(new URL("/login?error=oidc_off", base ?? request.url));
  }

  try {
    const state = randomToken();
    const nonce = randomToken();
    const { verifier, challenge } = newPkce();
    const next = safeNextPath(request.nextUrl.searchParams.get("next")) ?? "";
    const flow = await signFlowToken({ realm, state, nonce, verifier, next });
    const url = await buildAuthorizationUrl({ realm, state, nonce, challenge });

    const res = NextResponse.redirect(url);
    res.cookies.set("ejp_oidc", flow, { httpOnly: true, sameSite: "lax", secure: cookieSecure(), path: "/api/auth", maxAge: 600 });
    return res;
  } catch (e) {
    console.error("[oidc] start failed", e);
    return NextResponse.redirect(new URL("/login?error=oidc_failed", base));
  }
}
