import { prisma } from "@/lib/prisma";
import { getCurrentUserOrRedirect } from "@/lib/auth/get-current-user";
import { formatRoleLabel } from "@/lib/ui/labels";
import {
  btnOutline,
  btnPrimary,
  btnSmall,
  btnSmallDanger,
  btnSmallOutline,
  card,
  errorBox,
  field,
  fmtDateTime,
  h1,
  h2,
  hint,
  notice,
  page,
  subtitle,
  tableWrap,
  td,
  th,
} from "@/lib/ui/office";
import { MANUAL_ROLES } from "@/lib/auth/roles";

import { assignCuratorGroup, assignProgramHead, removeCuratorGroup, removeProgramHead, runGaudiSync, setGroupProgram, setManualRole } from "./actions";

export const dynamic = "force-dynamic";

export default async function AdminUsersPage(props: { searchParams?: { q?: string; ok?: string; error?: string } }) {
  const actor = await getCurrentUserOrRedirect();
  if (actor.role !== "ADMIN") {
    return (
      <main style={page}>
        <h1 style={h1}>Пользователи и роли</h1>
        <p style={subtitle}>Недостаточно прав.</p>
      </main>
    );
  }

  const q = (props.searchParams?.q ?? "").trim();
  const [users, programs, groups, heads, lastSync] = await Promise.all([
    prisma.appUser.findMany({
      where: {
        deletedAt: null,
        role: { not: "STUDENT" },
        ...(q ? { OR: [{ id: { contains: q, mode: "insensitive" } }, { displayName: { contains: q, mode: "insensitive" } }] } : {}),
      },
      orderBy: [{ displayName: "asc" }, { id: "asc" }],
      take: 40,
      select: {
        id: true,
        role: true,
        isActive: true,
        displayName: true,
        userRoles: { where: { isActive: true, deletedAt: null }, select: { roleCode: true, source: true } },
        programHeads: { where: { isActive: true, deletedAt: null }, select: { id: true, program: { select: { name: true } } } },
        curatorGroups: { where: { isActive: true, deletedAt: null }, select: { id: true, group: { select: { name: true } } } },
      },
    }),
    prisma.program.findMany({ where: { deletedAt: null, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.group.findMany({
      where: { deletedAt: null, isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, programId: true },
    }),
    prisma.userProgramHead.count({ where: { isActive: true, deletedAt: null } }),
    prisma.integrationLog.findFirst({
      where: { provider: "gaudi" },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true, status: true },
    }),
  ]);
  const withoutProgram = groups.filter((g) => !g.programId);

  return (
    <main style={page}>
      <h1 style={h1}>Пользователи и роли</h1>
      <p style={subtitle}>
        Преподавателей и студентов ЭЖП получает из Гауди. Роли «Куратор», «Администратор», «Учебная часть» и «Руководитель направления» назначаются здесь. Человеку можно дать несколько ролей, например преподаватель и куратор.
      </p>

      {props.searchParams?.ok ? <div style={{ ...notice, marginTop: 12 }}>{props.searchParams.ok}</div> : null}
      {props.searchParams?.error ? <div style={{ ...errorBox, marginTop: 12 }}>{props.searchParams.error}</div> : null}

      <section style={card}>
        <h2 style={h2}>Синхронизация с Гауди</h2>
        <p style={hint}>
          Последний обмен: {lastSync ? `${fmtDateTime(lastSync.createdAt)} (${lastSync.status === "success" ? "успешно" : "с ошибкой"})` : "ещё не было"}. Обычно обмен идёт сам, кнопка нужна, если данные в Гауди только что изменились.
        </p>
        <form action={runGaudiSync} style={{ marginTop: 8 }}>
          <button type="submit" style={btnOutline}>
            Синхронизировать сейчас
          </button>
        </form>
      </section>

      <section style={card}>
        <h2 style={h2}>Сотрудники и роли</h2>
        <form method="get" style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
          <input name="q" defaultValue={q} placeholder="Фамилия или ID (например T_101)" style={{ ...field, minWidth: 260 }} />
          <button type="submit" style={btnPrimary}>
            Найти
          </button>
        </form>
        <div style={{ ...tableWrap, marginTop: 12 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 760 }}>
            <thead>
              <tr>
                <th style={th}>ФИО</th>
                <th style={th}>ID</th>
                <th style={th}>Роли</th>
                <th style={th}>Назначить в ЭЖП</th>
              </tr>
            </thead>
            <tbody>
              {users.length === 0 ? (
                <tr>
                  <td style={td} colSpan={4}>
                    Никого не найдено.
                  </td>
                </tr>
              ) : null}
              {users.map((u) => {
                const roles = u.userRoles.length > 0 ? u.userRoles : u.role !== "NONE" ? [{ roleCode: u.role, source: "manual" }] : [];
                return (
                  <tr key={u.id} style={u.isActive ? undefined : { opacity: 0.55 }}>
                    <td style={{ ...td, fontWeight: 700 }}>{u.displayName ?? "-"}</td>
                    <td style={td}>{u.id}</td>
                    <td style={td}>
                      {roles.length === 0
                        ? "Нет роли"
                        : Array.from(new Set(roles.map((r) => formatRoleLabel(r.roleCode)))).join(", ")}
                      {u.programHeads.length > 0 ? (
                        <div style={{ fontSize: 12, color: "#6b7280" }}>Направления: {u.programHeads.map((h) => h.program.name).join(", ")}</div>
                      ) : null}
                      {u.curatorGroups.length > 0 ? (
                        <div style={{ fontSize: 12, color: "#6b7280" }}>Куратор групп: {u.curatorGroups.map((c) => c.group.name).join(", ")}</div>
                      ) : null}
                    </td>
                    <td style={td}>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        {MANUAL_ROLES.filter((code) => code === "ADMIN" || code === "ACADEMIC_OFFICE").map((code) => {
                          const row = u.userRoles.find((r) => r.roleCode === code);
                          const has = Boolean(row);
                          const fromEnv = row?.source === "bootstrap";
                          return (
                            <form key={code} action={setManualRole}>
                              <input type="hidden" name="userId" value={u.id} />
                              <input type="hidden" name="roleCode" value={code} />
                              <input type="hidden" name="enable" value={has ? "0" : "1"} />
                              <input type="hidden" name="q" value={q} />
                              <button
                                type="submit"
                                disabled={fromEnv}
                                title={fromEnv ? "Роль задана переменной BOOTSTRAP_ADMIN_IDS на сервере" : undefined}
                                style={has ? btnSmallDanger : btnSmallOutline}
                              >
                                {has ? "Снять" : "Дать"}: {formatRoleLabel(code)}
                              </button>
                            </form>
                          );
                        })}
                      </div>
                      <form action={assignProgramHead} style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
                        <input type="hidden" name="userId" value={u.id} />
                        <input type="hidden" name="q" value={q} />
                        <select name="programId" style={{ ...field, minHeight: 36, padding: "4px 8px" }} defaultValue="">
                          <option value="" disabled>
                            Направление…
                          </option>
                          {programs.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                        <button type="submit" style={btnSmall}>
                          Назначить руководителем
                        </button>
                      </form>
                      <form action={assignCuratorGroup} style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
                        <input type="hidden" name="userId" value={u.id} />
                        <input type="hidden" name="q" value={q} />
                        <select name="groupId" style={{ ...field, minHeight: 36, padding: "4px 8px" }} defaultValue="">
                          <option value="" disabled>
                            Группа…
                          </option>
                          {groups.map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.name}
                            </option>
                          ))}
                        </select>
                        <button type="submit" style={btnSmall}>
                          Назначить куратором
                        </button>
                      </form>
                      {u.curatorGroups.map((c) => (
                        <form key={c.id} action={removeCuratorGroup} style={{ marginTop: 4 }}>
                          <input type="hidden" name="id" value={c.id} />
                          <input type="hidden" name="q" value={q} />
                          <button type="submit" style={btnSmallDanger}>
                            Снять с группы «{c.group.name}»
                          </button>
                        </form>
                      ))}
                      {u.programHeads.map((h) => (
                        <form key={h.id} action={removeProgramHead} style={{ marginTop: 4 }}>
                          <input type="hidden" name="id" value={h.id} />
                          <input type="hidden" name="q" value={q} />
                          <button type="submit" style={btnSmallDanger}>
                            Снять с направления «{h.program.name}»
                          </button>
                        </form>
                      ))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p style={hint}>Руководителей направлений назначено: {heads}. Показаны первые 40 найденных сотрудников.</p>
      </section>

      <section style={card}>
        <h2 style={h2}>Группы и направления</h2>
        <p style={hint}>
          Гауди не передаёт, к какому направлению относится группа. Без привязки группа не попадает в аналитику руководителя направления.
          {withoutProgram.length > 0 ? ` Без направления сейчас: ${withoutProgram.length}.` : ""}
        </p>
        <div style={{ ...tableWrap, marginTop: 8 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 520 }}>
            <thead>
              <tr>
                <th style={th}>Группа</th>
                <th style={th}>Направление</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <tr key={g.id}>
                  <td style={{ ...td, fontWeight: 700 }}>{g.name}</td>
                  <td style={td}>
                    <form action={setGroupProgram} style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <input type="hidden" name="groupId" value={g.id} />
                      <input type="hidden" name="q" value={q} />
                      <select name="programId" defaultValue={g.programId ?? ""} style={{ ...field, minHeight: 36, padding: "4px 8px" }}>
                        <option value="">Не выбрано</option>
                        {programs.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                      <button type="submit" style={btnSmallOutline}>
                        Сохранить
                      </button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
