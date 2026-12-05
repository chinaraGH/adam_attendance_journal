import { NextResponse } from "next/server";

import { isScheduleConfigured } from "@/lib/schedule/client";
import { syncScheduleFromMatrix } from "@/lib/schedule/sync";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function isAuthorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = request.headers.get("x-cron-secret");
  if (header && header === secret) return true;
  const auth = request.headers.get("authorization");
  return Boolean(auth && auth === `Bearer ${secret}`);
}

/** Забирает недельное расписание из Schedule и раскладывает его по датам. Вызывается планировщиком ЭЖП. */
export async function POST(request: Request) {
  if (!isAuthorized(request)) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  if (!isScheduleConfigured()) return NextResponse.json({ ok: false, error: "SCHEDULE_API_URL не задан" }, { status: 503 });
  const summary = await syncScheduleFromMatrix();
  return NextResponse.json(summary, { status: summary.ok ? 200 : 502 });
}
