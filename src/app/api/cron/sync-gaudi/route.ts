import { NextResponse } from "next/server";

import { isGaudiConfigured } from "@/lib/gaudi/client";
import { syncFromGaudi } from "@/lib/gaudi/sync";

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

/** Забирает группы, студентов и сотрудников из API Гауди. Вызывается планировщиком ЭЖП по расписанию. */
export async function POST(request: Request) {
  if (!isAuthorized(request)) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  if (!isGaudiConfigured()) {
    return NextResponse.json({ ok: false, error: "GAUDI_API_URL и GAUDI_API_KEY не заданы" }, { status: 503 });
  }
  const summary = await syncFromGaudi();
  return NextResponse.json(summary, { status: summary.ok ? 200 : 502 });
}
