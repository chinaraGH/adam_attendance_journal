/** Настройки входа: Keycloak университета (OIDC) и тестовый вход по логину и паролю. */

export type OidcRealm = "student" | "staff";

export function appBaseUrl(): string | null {
  const v = process.env.APP_BASE_URL?.trim();
  return v ? v.replace(/\/+$/, "") : null;
}

export function oidcBaseUrl(): string {
  return (process.env.OIDC_BASE_URL?.trim() || "https://auth.adam.edu.kg").replace(/\/+$/, "");
}

export function oidcClientId(): string {
  return process.env.OIDC_CLIENT_ID?.trim() || "ezhp";
}

export function oidcClientSecret(realm: OidcRealm): string | null {
  const v = realm === "student" ? process.env.OIDC_STUDENT_CLIENT_SECRET : process.env.OIDC_STAFF_CLIENT_SECRET;
  return v?.trim() ? v.trim() : null;
}

/** Вход через Keycloak включён, когда задан адрес ЭЖП и секреты обоих realm. */
export function isOidcConfigured(): boolean {
  return Boolean(appBaseUrl() && oidcClientSecret("student") && oidcClientSecret("staff"));
}

/**
 * Тестовый вход по логину и паролю (UCHTEST1 и т. д.).
 * ENABLE_TEST_LOGIN=true включает его, ENABLE_TEST_LOGIN=false выключает.
 * Без этой переменной он работает только там, где вход через Keycloak не настроен (демо на Vercel, разработка).
 */
export function isTestLoginEnabled(): boolean {
  const flag = process.env.ENABLE_TEST_LOGIN?.trim().toLowerCase();
  if (flag === "true") return true;
  if (flag === "false") return false;
  return !isOidcConfigured();
}

/** Cookie с пометкой secure ставим только при https (иначе браузер не сохранит её на http). */
export function cookieSecure(): boolean {
  const forced = process.env.COOKIE_SECURE?.trim().toLowerCase();
  if (forced === "true") return true;
  if (forced === "false") return false;
  const base = appBaseUrl();
  if (base) return base.startsWith("https://");
  return process.env.NODE_ENV === "production";
}

export function sessionCookieOptions(maxAgeSeconds: number = 60 * 60 * 24 * 7) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: cookieSecure(),
    path: "/",
    maxAge: maxAgeSeconds,
  };
}

/** Безопасный адрес возврата после входа: только путь внутри приложения. */
export function safeNextPath(next: string | null | undefined): string | null {
  if (!next || typeof next !== "string") return null;
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return null;
  if (next.startsWith("/login") || next.startsWith("/api/auth")) return null;
  return next;
}
