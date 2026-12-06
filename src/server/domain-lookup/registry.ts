import { isDateKey } from "@/domain/rome-time";

export type RegistryData = {
  registrar: string | null;
  registeredAt: Date | null;
  expiresAt: Date | null;
  nameservers: string[];
  statuses: string[];
};

export function fillMissingRegistryData(primary: RegistryData, secondary: RegistryData): RegistryData {
  return {
    registrar: primary.registrar ?? secondary.registrar,
    registeredAt: primary.registeredAt ?? secondary.registeredAt,
    expiresAt: primary.expiresAt ?? secondary.expiresAt,
    nameservers: primary.nameservers.length ? primary.nameservers : secondary.nameservers,
    statuses: primary.statuses.length ? primary.statuses : secondary.statuses,
  };
}

const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const pad = (part: string | number) => String(part).padStart(2, "0");

export function parseRegistryDate(raw: string): Date | null {
  let text = raw.trim().replace(/^(\d{4}-\d{2}-\d{2})Z$/i, "$1");
  const dayMonth = /^(\d{1,2})[-.]([a-z]{3}|\d{1,2})[-.](\d{4})$/i.exec(text);
  if (dayMonth) {
    const [, day, month, year] = dayMonth;
    const number = /^\d+$/.test(month) ? Number(month) : months.indexOf(month.toLowerCase()) + 1;
    text = `${year}-${pad(number)}-${pad(day)}`;
  } else {
    text = text.replace(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})(?=$|T| )/,
      (_, year, month, day) => `${year}-${pad(month)}-${pad(day)}`);
  }
  const format = /^(\d{4}-\d{2}-\d{2})(?:[T ]((?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?)?$/i;
  const match = format.exec(text);
  if (!match || !isDateKey(match[1])) return null;
  const date = new Date(`${match[1]}T${match[2] ?? "00:00:00"}${match[3] ?? "Z"}`);
  return Number.isNaN(date.getTime()) ? null : date;
}
