import { isOidcConfigured } from "@/lib/auth/config";

export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  oidc_failed: "Не удалось войти через университетскую систему. Попробуйте ещё раз.",
  oidc_denied: "Вход отменён.",
  oidc_off: "Вход через университетскую систему не настроен.",
  no_access: "Для вашей учётной записи нет доступа к ЭЖП. Если вы студент или сотрудник университета, обратитесь в учебную часть.",
  no_role: "В ЭЖП вам пока не назначена роль. Обратитесь в учебную часть.",
  gaudi_unavailable: "Сейчас нельзя проверить вашу учётную запись в Гауди. Попробуйте позже.",
};

const buttonStyle = {
  display: "block",
  textAlign: "center" as const,
  border: "1px solid #111827",
  borderRadius: 12,
  padding: "12px 14px",
  fontWeight: 900,
  fontSize: 15,
  textDecoration: "none",
  color: "white",
  background: "#111827",
};

export default async function LoginPage(props: { searchParams?: { error?: string; next?: string } }) {
  const oidc = isOidcConfigured();
  const error = props.searchParams?.error ? ERRORS[props.searchParams.error] ?? null : null;
  const next = props.searchParams?.next && props.searchParams.next.startsWith("/") && !props.searchParams.next.startsWith("//") ? props.searchParams.next : "";
  const nextQuery = next ? `&next=${encodeURIComponent(next)}` : "";

  return (
    <main style={{ padding: 24, maxWidth: 520, margin: "0 auto" }}>
      <h1 style={{ fontSize: 24, fontWeight: 900, letterSpacing: "-0.02em" }}>Вход</h1>

      {error ? (
        <div
          style={{ marginTop: 16, borderRadius: 12, border: "1px solid #fecaca", background: "#fef2f2", padding: "10px 12px", fontSize: 13, fontWeight: 800, color: "#b91c1c" }}
          role="alert"
        >
          {error}
        </div>
      ) : null}

      {oidc ? (
        <div style={{ marginTop: 16, display: "grid", gap: 10 }}>
          <a href={`/api/auth/oidc/start?realm=student${nextQuery}`} style={buttonStyle}>
            Войти как студент
          </a>
          <a href={`/api/auth/oidc/start?realm=staff${nextQuery}`} style={buttonStyle}>
            Войти как сотрудник
          </a>
          <p style={{ fontSize: 12, color: "#6b7280", fontWeight: 700, margin: 0 }}>
            Логин и пароль вводятся на странице университетской системы входа. ЭЖП пароль не видит.
          </p>
        </div>
      ) : null}

      {!oidc ? (
        <p style={{ marginTop: 16, fontSize: 13, color: "#6b7280", fontWeight: 700 }}>
          Вход через университетскую систему не настроен. Обратитесь к администратору сервера.
        </p>
      ) : null}
    </main>
  );
}
