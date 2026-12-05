import Link from "next/link";

import { prisma } from "@/lib/prisma";
import { getCurrentUserOrRedirect } from "@/lib/auth/get-current-user";
import { getBishkekNow } from "@/lib/time/bishkek-now";
import { getEffectiveClassSessionStatus } from "@/lib/class-session/effective-status";
import { formatClassSessionStatusLabel, formatDisciplineLabel } from "@/lib/ui/labels";
import { addDaysIso, bishkekDayRange, formatClock, formatDayLabel, formatShortDay, isIsoDate, isoWeekday, mondayOf, todayIso } from "@/lib/schedule/dates";

export const dynamic = "force-dynamic";

type View = "day" | "week";

function href(date: string, view: View) {
  return `/teacher?date=${date}${view === "week" ? "&view=week" : ""}`;
}

function ucFirst(s: string) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

const pill = "rounded-xl px-3.5 py-2 text-sm font-black border transition-colors whitespace-nowrap";
const pillOn = `${pill} bg-gray-900 border-gray-900 text-white`;
const pillOff = `${pill} bg-white border-gray-300 text-gray-900 hover:bg-gray-50`;

export default async function HomePage(props: { searchParams?: { date?: string; view?: string } }) {
  const actor = await getCurrentUserOrRedirect();
  const today = todayIso();
  const date = isIsoDate(props.searchParams?.date) ? (props.searchParams!.date as string) : today;
  const view: View = props.searchParams?.view === "week" ? "week" : "day";

  const weekStart = mondayOf(date);
  const rangeFrom = view === "week" ? weekStart : date;
  const rangeTo = view === "week" ? addDaysIso(weekStart, 7) : addDaysIso(date, 1);
  const start = bishkekDayRange(rangeFrom).start;
  const end = bishkekDayRange(rangeTo).start;

  const sessions = await prisma.classSession.findMany({
    where: { teacherId: actor.id, isActive: true, deletedAt: null, startTime: { gte: start, lt: end } },
    orderBy: [{ startTime: "asc" }, { id: "asc" }],
    select: {
      id: true,
      disciplineId: true,
      startTime: true,
      endTime: true,
      openedAt: true,
      status: true,
      statusV2: true,
      classroom: true,
      lessonType: true,
      group: { select: { id: true, name: true, _count: { select: { students: true } } } },
      discipline: { select: { name: true } },
    },
  });

  const marked = await prisma.attendance.groupBy({
    by: ["classSessionId"],
    where: { classSessionId: { in: sessions.map((s) => s.id) }, isActive: true, deletedAt: null, statusV2: { not: null } },
    _count: { _all: true },
  });
  const markedBySession = new Map(marked.map((m) => [m.classSessionId, m._count._all]));

  const nowBishkek = getBishkekNow();
  const rows = sessions.map((s) => {
    const effective = getEffectiveClassSessionStatus({
      startTime: s.startTime,
      endTime: s.endTime,
      openedAt: s.openedAt,
      status: s.status,
      statusV2: s.statusV2,
      now: nowBishkek,
    });
    return { s, effective, total: s.group._count.students, markedCount: markedBySession.get(s.id) ?? 0 };
  });

  // Группы, у которых занятие идёт одновременно в одной аудитории, показываем одной карточкой.
  type Row = (typeof rows)[number];
  type Cluster = { key: string; day: string; items: Row[] };
  const clusters: Cluster[] = [];
  const byKey = new Map<string, Cluster>();
  for (const r of rows) {
    const day = new Date(r.s.startTime.getTime() + 6 * 3600_000).toISOString().slice(0, 10);
    const key = `${r.s.disciplineId}|${r.s.startTime.getTime()}|${r.s.classroom ?? ""}`;
    let c = byKey.get(key);
    if (!c) {
      c = { key, day, items: [] };
      byKey.set(key, c);
      clusters.push(c);
    }
    c.items.push(r);
  }
  clusters.forEach((c) => c.items.sort((a, b) => a.s.group.name.localeCompare(b.s.group.name, "ru")));

  const meta = (c: Cluster) => {
    const s = c.items[0].s;
    return {
      time: `${formatClock(s.startTime)}–${formatClock(s.endTime)}`,
      title: formatDisciplineLabel({ disciplineId: s.disciplineId, disciplineName: s.discipline?.name }),
      type: s.lessonType,
      room: s.classroom,
    };
  };

  const days = view === "week" ? [0, 1, 2, 3, 4, 5, 6].map((i) => addDaysIso(weekStart, i)) : [date];
  const visibleDays = view === "week" ? days.filter((d) => isoWeekday(d) <= 6 || clusters.some((c) => c.day === d)) : days;
  const step = view === "week" ? 7 : 1;

  return (
    <main className="p-4 sm:p-6 max-w-5xl mx-auto">
      <div className="flex flex-wrap items-center gap-2.5 mb-5">
        <Link href="/teacher/tech-card" className="border border-blue-600 bg-blue-600 hover:bg-blue-700 text-white rounded-xl px-4 py-2.5 font-black transition-colors text-center shadow-sm w-full sm:w-auto">
          Технологические карты
        </Link>
        <Link href="/teacher/control" className="border border-blue-600 bg-blue-600 hover:bg-blue-700 text-white rounded-xl px-4 py-2.5 font-black transition-colors text-center shadow-sm w-full sm:w-auto">
          Контрольные точки
        </Link>
        <Link href="/points-report" className="border border-blue-600 bg-blue-600 hover:bg-blue-700 text-white rounded-xl px-4 py-2.5 font-black transition-colors text-center shadow-sm w-full sm:w-auto">
          Итоги
        </Link>
        <Link href="/teacher/reports" className="border border-gray-900 rounded-xl px-4 py-2.5 font-black text-gray-900 bg-white hover:bg-gray-50 transition-colors text-center w-full sm:w-auto">
          Просмотр отчетов
        </Link>
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-3">
        <Link href={href(date, "day")} className={view === "day" ? pillOn : pillOff}>
          День
        </Link>
        <Link href={href(date, "week")} className={view === "week" ? pillOn : pillOff}>
          Неделя
        </Link>
        <span className="mx-1 text-gray-300">|</span>
        <Link href={href(addDaysIso(date, -step), view)} className={pillOff} aria-label="Назад">
          ‹
        </Link>
        {view === "day" ? (
          <>
            <Link href={href(addDaysIso(today, -1), "day")} className={date === addDaysIso(today, -1) ? pillOn : pillOff}>
              Вчера
            </Link>
            <Link href={href(today, "day")} className={date === today ? pillOn : pillOff}>
              Сегодня
            </Link>
            <Link href={href(addDaysIso(today, 1), "day")} className={date === addDaysIso(today, 1) ? pillOn : pillOff}>
              Завтра
            </Link>
          </>
        ) : (
          <Link href={href(today, "week")} className={weekStart === mondayOf(today) ? pillOn : pillOff}>
            Эта неделя
          </Link>
        )}
        <Link href={href(addDaysIso(date, step), view)} className={pillOff} aria-label="Вперёд">
          ›
        </Link>
      </div>

      <div className="text-gray-600 font-bold mb-4">
        {view === "day" ? ucFirst(formatDayLabel(date)) : `${ucFirst(formatShortDay(weekStart))} – ${formatShortDay(addDaysIso(weekStart, 5))}`}
      </div>

      {view === "day" ? (
        clusters.length === 0 ? (
          <p className="text-gray-500 text-center py-12">На этот день занятий нет.</p>
        ) : (
          <div className="grid gap-4">
            {clusters.map((c) => {
              const m = meta(c);
              return (
                <div key={c.key} className="border border-gray-200 rounded-2xl bg-white shadow-sm overflow-hidden">
                  <div className="p-4 sm:p-5 border-b border-gray-100">
                    <div className="font-black text-lg text-gray-900 leading-tight">{m.title}</div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-gray-600 font-bold text-sm">
                      <span>{m.time}</span>
                      {m.type ? <span>{ucFirst(m.type)}</span> : null}
                      {m.room ? <span>ауд. {m.room}</span> : null}
                    </div>
                  </div>
                  <div className="divide-y divide-gray-100">
                    {c.items.map(({ s, effective, total, markedCount }) => {
                      const isFilled = total > 0 && markedCount >= total;
                      const isActive = effective === "active";
                      const isReadOnly = effective === "finished" || effective === "auto_closed" || effective === "cancelled";
                      const inner = (
                        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3">
                          <div>
                            <div className="font-black text-gray-900">{s.group.name}</div>
                            <div className="text-xs sm:text-sm text-gray-500 font-medium">
                              {formatClassSessionStatusLabel(effective)} · отмечено {markedCount}/{total}
                            </div>
                          </div>
                          <div className={`text-sm font-extrabold whitespace-nowrap ${isActive ? "text-blue-600" : isReadOnly ? "text-gray-700" : "text-gray-400"}`}>
                            {isActive ? (isFilled ? "Открыть журнал ›" : "Заполнить ›") : isReadOnly ? "Просмотр ›" : "Позже"}
                          </div>
                        </div>
                      );
                      return effective === "scheduled" ? (
                        <div key={s.id}>{inner}</div>
                      ) : (
                        <Link key={s.id} href={`/attendance/${s.id}`} style={{ textDecoration: "none", color: "inherit" }} className="block hover:bg-gray-50">
                          {inner}
                        </Link>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : (
        <div className="grid gap-4">
          {visibleDays.map((d) => {
            const list = clusters.filter((c) => c.day === d);
            return (
              <section key={d} className={`border rounded-2xl bg-white overflow-hidden ${d === today ? "border-blue-300" : "border-gray-200"}`}>
                <Link href={href(d, "day")} className={`block px-4 py-2.5 font-black ${d === today ? "bg-blue-50 text-blue-900" : "bg-gray-50 text-gray-900"}`} style={{ textDecoration: "none" }}>
                  {ucFirst(formatShortDay(d))}
                  {d === today ? " · сегодня" : ""}
                </Link>
                {list.length === 0 ? (
                  <div className="px-4 py-3 text-sm text-gray-400">Занятий нет</div>
                ) : (
                  <div className="divide-y divide-gray-100">
                    {list.map((c) => {
                      const m = meta(c);
                      return (
                        <Link key={c.key} href={href(d, "day")} className="px-4 py-3 flex gap-3 hover:bg-gray-50" style={{ textDecoration: "none", color: "inherit" }}>
                          <div className="font-black text-gray-900 tabular-nums w-14 shrink-0">{m.time.split("–")[0]}</div>
                          <div className="min-w-0">
                            <div className="font-bold text-gray-900">{m.title}</div>
                            <div className="text-sm text-gray-600">
                              {c.items.map((i) => i.s.group.name).join(", ")}
                              {m.type ? ` · ${m.type}` : ""}
                              {m.room ? ` · ауд. ${m.room}` : ""}
                            </div>
                          </div>
                        </Link>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </main>
  );
}
