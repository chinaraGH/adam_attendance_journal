/** Сопоставление имён из Schedule (там нет ID) с преподавателями и группами из Гауди. */

export function normalizeName(raw: string): string {
  return String(raw ?? "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[.,]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeGroupName(raw: string): string {
  return String(raw ?? "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[‐-―−]/g, "-")
    .replace(/\s*-\s*/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/** Название дисциплины для сравнения: без регистра и лишних пробелов. */
export function normalizeDisciplineName(raw: string): string {
  return String(raw ?? "").replace(/\s+/g, " ").trim().toLowerCase().replace(/ё/g, "е");
}

export type TeacherCandidate = { id: string; name: string };
export type TeacherMatch = { kind: "ok"; id: string } | { kind: "none" } | { kind: "ambiguous"; ids: string[] };

function tokens(raw: string): string[] {
  return normalizeName(raw).split(" ").filter(Boolean);
}

/**
 * Фамилия и имя должны совпасть. Отчество сравнивается по первой букве (в Гауди бывает «Т.»),
 * если оно есть с обеих сторон. Если подходит несколько человек, совпадение считается неоднозначным.
 */
export function matchTeacher(scheduleName: string, teachers: TeacherCandidate[]): TeacherMatch {
  const st = tokens(scheduleName);
  if (st.length < 2) return { kind: "none" };

  const full = st.join(" ");
  const exact = teachers.filter((t) => tokens(t.name).join(" ") === full);
  if (exact.length === 1) return { kind: "ok", id: exact[0].id };

  let cands = teachers.filter((t) => {
    const tt = tokens(t.name);
    return tt.length >= 2 && tt[0] === st[0] && tt[1] === st[1];
  });
  const sMid = st[2];
  if (sMid) {
    cands = cands.filter((t) => {
      const tMid = tokens(t.name)[2];
      return !tMid || tMid[0] === sMid[0];
    });
  }
  if (cands.length === 1) return { kind: "ok", id: cands[0].id };
  if (cands.length === 0) return { kind: "none" };

  if (sMid) {
    const strict = cands.filter((t) => tokens(t.name)[2] === sMid);
    if (strict.length === 1) return { kind: "ok", id: strict[0].id };
  }
  return { kind: "ambiguous", ids: cands.map((c) => c.id) };
}

/** Заглушки вместо преподавателя. */
export function isPlaceholderLector(raw: string): boolean {
  const s = String(raw ?? "").trim();
  return s === "" || /^[-–—_.?]+$/.test(s);
}
