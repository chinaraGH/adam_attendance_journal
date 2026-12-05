import { prisma } from "@/lib/prisma";
import { getCurrentUserOrRedirect } from "@/lib/auth/get-current-user";
import { isScheduleConfigured } from "@/lib/schedule/client";
import { MATRIX_SOURCE } from "@/lib/schedule/sync";
import {
  btnOutline,
  btnSmall,
  btnSmallDanger,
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

import { linkScheduleName, removeScheduleAlias, runScheduleSync } from "./actions";

export const dynamic = "force-dynamic";

type Unmatched = { name: string; lessons: number };
type Ambiguous = { name: string; lessons: number; candidates: string[] };
type LogDetails = {
  message?: string | null;
  templateRows?: number;
  withoutLector?: number;
  created?: number;
  updated?: number;
  revived?: number;
  removed?: number;
  keptWithMarks?: number;
  window?: { from: string; to: string } | null;
  unmatchedTeachers?: Unmatched[];
  ambiguousTeachers?: Ambiguous[];
  unmatchedGroups?: Unmatched[];
  warnings?: string[];
};

export default async function AdminSchedulePage(props: { searchParams?: { ok?: string; error?: string } }) {
  const actor = await getCurrentUserOrRedirect();
  if (actor.role !== "ADMIN") {
    return (
      <main style={page}>
        <h1 style={h1}>Расписание</h1>
        <p style={subtitle}>Недостаточно прав.</p>
      </main>
    );
  }

  const [last, lastOk, teachers, groups, aliases, total, upcoming] = await Promise.all([
    prisma.integrationLog.findFirst({ where: { provider: "schedule" }, orderBy: { createdAt: "desc" }, select: { createdAt: true, status: true, details: true } }),
    prisma.integrationLog.findFirst({ where: { provider: "schedule", status: "success" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
    prisma.teacher.findMany({ where: { isActive: true, deletedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.group.findMany({ where: { isActive: true, deletedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.scheduleNameAlias.findMany({ orderBy: [{ kind: "asc" }, { scheduleName: "asc" }] }),
    prisma.classSession.count({ where: { source: MATRIX_SOURCE, isActive: true, deletedAt: null } }),
    prisma.classSession.count({ where: { source: MATRIX_SOURCE, isActive: true, deletedAt: null, startTime: { gt: new Date() } } }),
  ]);
  const d = (last?.details ?? {}) as unknown as LogDetails;
  const teacherName = new Map(teachers.map((t) => [t.id, t.name]));
  const groupName = new Map(groups.map((g) => [g.id, g.name]));
  const unmatchedTeachers: Array<Unmatched & { hint?: string }> = [
    ...(d.unmatchedTeachers ?? []),
    ...(d.ambiguousTeachers ?? []).map((a) => ({ name: a.name, lessons: a.lessons, hint: `Подходят: ${a.candidates.join("; ")}` })),
  ];
  const unmatchedGroups = d.unmatchedGroups ?? [];

  const picker = (kind: "TEACHER" | "GROUP", name: string, options: { id: string; name: string }[]) => (
    <form action={linkScheduleName} style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="scheduleName" value={name} />
      <select name="targetId" defaultValue="" style={{ ...field, minWidth: 240, width: "auto" }}>
        <option value="">{kind === "TEACHER" ? "Выберите преподавателя" : "Выберите группу"}</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
      <button type="submit" style={btnSmall}>
        Связать
      </button>
    </form>
  );

  return (
    <main style={page}>
      <h1 style={h1}>Расписание</h1>
      <p style={subtitle}>
        ЭЖП сама забирает недельное расписание из Schedule и раскладывает его по датам открытого семестра. В Schedule нет ID преподавателей и групп, поэтому они сопоставляются с Гауди по имени. Если имя записано иначе, свяжите его вручную ниже.
      </p>

      {props.searchParams?.ok ? <div style={{ ...notice, marginTop: 12 }}>{props.searchParams.ok}</div> : null}
      {props.searchParams?.error ? <div style={{ ...errorBox, marginTop: 12 }}>{props.searchParams.error}</div> : null}
      {!isScheduleConfigured() ? <div style={{ ...errorBox, marginTop: 12 }}>Адрес Schedule не задан: укажите SCHEDULE_API_URL в настройках сервера.</div> : null}

      <section style={card}>
        <h2 style={h2}>Загрузка расписания</h2>
        <p style={hint}>
          Последняя загрузка: {last ? `${fmtDateTime(last.createdAt)} (${last.status === "success" ? "успешно" : "с ошибкой"})` : "ещё не было"}.
          {lastOk && last?.status !== "success" ? ` Последняя успешная: ${fmtDateTime(lastOk.createdAt)}.` : ""}
        </p>
        {last ? (
          <div style={{ marginTop: 8, display: "grid", gap: 4, fontSize: 14 }}>
            {d.message ? <div style={last.status === "success" ? undefined : { color: "#991b1b", fontWeight: 700 }}>{d.message}</div> : null}
            <div>Строк в расписании: {d.templateRows ?? 0}. Без преподавателя («---»): {d.withoutLector ?? 0}.</div>
            {d.window ? <div>Период: с {d.window.from} по {d.window.to}.</div> : null}
            <div>
              При последней загрузке: создано {d.created ?? 0}, изменено {(d.updated ?? 0) + (d.revived ?? 0)}, убрано {d.removed ?? 0}.
              {d.keptWithMarks ? ` Оставлено с отметками: ${d.keptWithMarks}.` : ""}
            </div>
            {(d.warnings ?? []).map((w) => (
              <div key={w} style={{ color: "#92400e", fontWeight: 700 }}>
                {w}
              </div>
            ))}
          </div>
        ) : null}
        <div style={{ marginTop: 8, fontSize: 14 }}>Занятий в базе из Schedule: {total}, впереди: {upcoming}.</div>
        <form action={runScheduleSync} style={{ marginTop: 10 }}>
          <button type="submit" style={btnOutline}>
            Загрузить сейчас
          </button>
        </form>
      </section>

      <section style={card}>
        <h2 style={h2}>Преподаватели, которых не удалось найти в Гауди</h2>
        <p style={hint}>Занятия этих преподавателей пока не загружены. Фамилия и имя должны совпадать с Гауди, отчество можно писать инициалом.</p>
        <div style={{ ...tableWrap, marginTop: 10 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 640 }}>
            <thead>
              <tr>
                <th style={th}>Как в расписании</th>
                <th style={th}>Строк</th>
                <th style={th}>Связать с</th>
              </tr>
            </thead>
            <tbody>
              {unmatchedTeachers.length === 0 ? (
                <tr>
                  <td style={td} colSpan={3}>
                    Все преподаватели сопоставлены.
                  </td>
                </tr>
              ) : null}
              {unmatchedTeachers.map((t) => (
                <tr key={t.name}>
                  <td style={{ ...td, fontWeight: 700 }}>
                    {t.name}
                    {t.hint ? <div style={{ fontSize: 12, color: "#6b7280", fontWeight: 400 }}>{t.hint}</div> : null}
                  </td>
                  <td style={td}>{t.lessons}</td>
                  <td style={td}>{picker("TEACHER", t.name, teachers)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section style={card}>
        <h2 style={h2}>Группы, которых не удалось найти в Гауди</h2>
        <div style={{ ...tableWrap, marginTop: 10 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 640 }}>
            <thead>
              <tr>
                <th style={th}>Как в расписании</th>
                <th style={th}>Строк</th>
                <th style={th}>Связать с</th>
              </tr>
            </thead>
            <tbody>
              {unmatchedGroups.length === 0 ? (
                <tr>
                  <td style={td} colSpan={3}>
                    Все группы сопоставлены.
                  </td>
                </tr>
              ) : null}
              {unmatchedGroups.map((g) => (
                <tr key={g.name}>
                  <td style={{ ...td, fontWeight: 700 }}>{g.name}</td>
                  <td style={td}>{g.lessons}</td>
                  <td style={td}>{picker("GROUP", g.name, groups)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section style={card}>
        <h2 style={h2}>Ручные связи</h2>
        <div style={{ ...tableWrap, marginTop: 10 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 640 }}>
            <thead>
              <tr>
                <th style={th}>Тип</th>
                <th style={th}>В расписании</th>
                <th style={th}>В Гауди</th>
                <th style={th} />
              </tr>
            </thead>
            <tbody>
              {aliases.length === 0 ? (
                <tr>
                  <td style={td} colSpan={4}>
                    Ручных связей нет.
                  </td>
                </tr>
              ) : null}
              {aliases.map((a) => (
                <tr key={a.id}>
                  <td style={td}>{a.kind === "TEACHER" ? "Преподаватель" : "Группа"}</td>
                  <td style={td}>{a.scheduleName}</td>
                  <td style={td}>{(a.kind === "TEACHER" ? teacherName.get(a.targetId) : groupName.get(a.targetId)) ?? `${a.targetId} (не найден)`}</td>
                  <td style={td}>
                    <form action={removeScheduleAlias}>
                      <input type="hidden" name="id" value={a.id} />
                      <button type="submit" style={btnSmallDanger}>
                        Убрать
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
