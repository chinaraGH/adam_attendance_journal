/** Клиент API Гауди для ЭЖП (v1): только чтение, ключ в заголовке Authorization: Api-Key. */

export type GaudiGroup = { id: number; name: string; isActive: boolean };
export type GaudiStudent = {
  id: string; // S_<ID>
  fullName: string;
  role?: string;
  groupId: number;
  groupName?: string;
  isActive: boolean;
};
export type GaudiStaff = {
  id: string; // T_<ID>
  fullName: string;
  roles: string[];
  curatedGroupIds?: number[];
  isActive: boolean;
};

/**
 * Внутренний ID всегда с префиксом (S_ студент, T_ сотрудник): у студентов и сотрудников номера в Гауди могут совпадать.
 * Принимает и голое число, и ID уже с префиксом.
 */
export function normalizeGaudiId(kind: "student" | "staff", raw: string | number): string {
  const digits = String(raw).trim().replace(/^[ST]_/i, "");
  return `${kind === "student" ? "S_" : "T_"}${digits}`;
}

export class GaudiUnavailableError extends Error {}
export class GaudiConfigError extends Error {}

function baseUrl(): string {
  const raw = process.env.GAUDI_API_URL?.trim();
  if (!raw) throw new GaudiConfigError("GAUDI_API_URL не задан");
  return raw.replace(/\/+$/, "");
}

function apiKey(): string {
  const key = process.env.GAUDI_API_KEY?.trim();
  if (!key) throw new GaudiConfigError("GAUDI_API_KEY не задан");
  return key;
}

export function isGaudiConfigured(): boolean {
  return Boolean(process.env.GAUDI_API_URL?.trim() && process.env.GAUDI_API_KEY?.trim());
}

const RETRY_DELAYS_MS = [1_000, 3_000, 8_000];

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

/** GET с повторами при сбоях сети и ответах 5xx/429. 404 возвращает как null. */
export async function gaudiGet<T>(pathOrUrl: string): Promise<T | null> {
  const url = /^https?:\/\//i.test(pathOrUrl) ? pathOrUrl : `${baseUrl()}/${pathOrUrl.replace(/^\/+/, "")}`;
  let lastError = "";
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      const res = await fetch(url, {
        method: "GET",
        headers: { Authorization: `Api-Key ${apiKey()}`, Accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(20_000),
      });
      if (res.status === 404) return null;
      if (res.status === 401 || res.status === 403) {
        throw new GaudiConfigError(`Гауди отклонило ключ API (HTTP ${res.status})`);
      }
      if (res.ok) return (await res.json()) as T;
      lastError = `HTTP ${res.status}`;
      if (res.status < 500 && res.status !== 429) throw new GaudiUnavailableError(`Гауди ответило ${lastError}`);
    } catch (e) {
      if (e instanceof GaudiConfigError || e instanceof GaudiUnavailableError) throw e;
      lastError = e instanceof Error ? e.message : String(e);
    }
    if (attempt < RETRY_DELAYS_MS.length) await sleep(RETRY_DELAYS_MS[attempt]);
  }
  throw new GaudiUnavailableError(`Гауди недоступно: ${lastError}`);
}

/** Список целиком. Понимает и простой массив, и постраничный ответ {results, next}. */
export async function gaudiList<T>(path: string): Promise<T[]> {
  const out: T[] = [];
  let next: string | null = path;
  for (let page = 0; next && page < 500; page++) {
    const data: unknown = await gaudiGet<unknown>(next);
    if (data === null) break;
    if (Array.isArray(data)) {
      out.push(...(data as T[]));
      next = null;
    } else if (data && typeof data === "object" && Array.isArray((data as any).results)) {
      out.push(...((data as any).results as T[]));
      const n = (data as any).next;
      next = typeof n === "string" && n ? n : null;
    } else {
      throw new GaudiUnavailableError("Неожиданный формат ответа Гауди");
    }
  }
  return out;
}

export const listGroups = () => gaudiList<GaudiGroup>("groups/");
const withStudentId = (s: GaudiStudent): GaudiStudent => ({ ...s, id: normalizeGaudiId("student", s.id) });
const withStaffId = (s: GaudiStaff): GaudiStaff => ({ ...s, id: normalizeGaudiId("staff", s.id) });

export const listStudents = async () => (await gaudiList<GaudiStudent>("students/")).map(withStudentId);
export const listStaff = async () => (await gaudiList<GaudiStaff>("staff/")).map(withStaffId);
/** idInPath - как ID записан в пути запроса: число или с префиксом. В ответе id приводится к виду S_<число>. */
export const getStudent = async (idInPath: string) => {
  const r = await gaudiGet<GaudiStudent>(`students/${encodeURIComponent(idInPath)}/`);
  return r ? withStudentId(r) : null;
};
export const getStaff = async (idInPath: string) => {
  const r = await gaudiGet<GaudiStaff>(`staff/${encodeURIComponent(idInPath)}/`);
  return r ? withStaffId(r) : null;
};
