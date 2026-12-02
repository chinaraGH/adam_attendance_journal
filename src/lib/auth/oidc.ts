import { createHash, randomBytes } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";

import { appBaseUrl, oidcBaseUrl, oidcClientId, oidcClientSecret, type OidcRealm } from "@/lib/auth/config";

type Discovery = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  end_session_endpoint?: string;
};

const discoveryCache = new Map<OidcRealm, { at: number; value: Discovery }>();
const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
const DISCOVERY_TTL_MS = 60 * 60 * 1000;

export function realmIssuer(realm: OidcRealm): string {
  return `${oidcBaseUrl()}/realms/${realm}`;
}

export function isRealm(value: unknown): value is OidcRealm {
  return value === "student" || value === "staff";
}

export async function discover(realm: OidcRealm): Promise<Discovery> {
  const cached = discoveryCache.get(realm);
  if (cached && Date.now() - cached.at < DISCOVERY_TTL_MS) return cached.value;
  const res = await fetch(`${realmIssuer(realm)}/.well-known/openid-configuration`, {
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`OIDC discovery failed (${realm}): HTTP ${res.status}`);
  const d = (await res.json()) as Discovery;
  if (!d.authorization_endpoint || !d.token_endpoint || !d.jwks_uri || !d.issuer) {
    throw new Error(`OIDC discovery incomplete (${realm})`);
  }
  discoveryCache.set(realm, { at: Date.now(), value: d });
  return d;
}

export function redirectUri(): string {
  const base = appBaseUrl();
  if (!base) throw new Error("APP_BASE_URL is not set");
  return `${base}/api/auth/callback`;
}

function b64url(buf: Buffer) {
  return buf.toString("base64url");
}

export function newPkce() {
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  return { verifier, challenge };
}

export function randomToken() {
  return b64url(randomBytes(24));
}

export async function buildAuthorizationUrl(input: { realm: OidcRealm; state: string; nonce: string; challenge: string }) {
  const d = await discover(input.realm);
  const url = new URL(d.authorization_endpoint);
  url.searchParams.set("client_id", oidcClientId());
  url.searchParams.set("redirect_uri", redirectUri());
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid profile");
  url.searchParams.set("state", input.state);
  url.searchParams.set("nonce", input.nonce);
  url.searchParams.set("code_challenge", input.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

/** Меняет code на токены, проверяет id_token (подпись, издателя, аудиторию, nonce) и возвращает preferred_username. */
export async function exchangeCodeForUsername(input: {
  realm: OidcRealm;
  code: string;
  verifier: string;
  nonce: string;
}): Promise<string> {
  const secret = oidcClientSecret(input.realm);
  if (!secret) throw new Error("OIDC client secret is not configured");
  const d = await discover(input.realm);

  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: redirectUri(),
    client_id: oidcClientId(),
    client_secret: secret,
    code_verifier: input.verifier,
  });
  const res = await fetch(d.token_endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body,
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`OIDC token exchange failed: HTTP ${res.status}`);
  const tokens = (await res.json()) as { id_token?: string };
  if (!tokens.id_token) throw new Error("OIDC response has no id_token");

  let jwks = jwksCache.get(d.jwks_uri);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(d.jwks_uri));
    jwksCache.set(d.jwks_uri, jwks);
  }
  const { payload } = await jwtVerify(tokens.id_token, jwks, { issuer: d.issuer, audience: oidcClientId() });
  if (payload.nonce !== input.nonce) throw new Error("OIDC nonce mismatch");

  const username = typeof payload.preferred_username === "string" ? payload.preferred_username.trim() : "";
  if (!/^\d+$/.test(username)) throw new Error("OIDC preferred_username is not a numeric Gaudi ID");
  return username;
}

export async function endSessionUrl(realm: OidcRealm): Promise<string | null> {
  try {
    const d = await discover(realm);
    if (!d.end_session_endpoint) return null;
    const base = appBaseUrl();
    if (!base) return null;
    const url = new URL(d.end_session_endpoint);
    url.searchParams.set("client_id", oidcClientId());
    url.searchParams.set("post_logout_redirect_uri", `${base}/login`);
    return url.toString();
  } catch {
    return null;
  }
}
