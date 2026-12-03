/**
 * Делит ФИО из Гауди на части: первое слово - фамилия, второе - имя, всё остальное - отчество.
 * "Асанов Бакыт" -> фамилия Асанов, имя Бакыт, отчество пусто.
 * "Асанов Бакыт Т." -> отчество "Т.". "Асанова Айпери Бакыт кызы" -> отчество "Бакыт кызы".
 */
export function splitFullName(fullName: string): { lastName: string | null; firstName: string | null; middleName: string | null } {
  const parts = String(fullName ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return {
    lastName: parts[0] ?? null,
    firstName: parts[1] ?? null,
    middleName: parts.length > 2 ? parts.slice(2).join(" ") : null,
  };
}
