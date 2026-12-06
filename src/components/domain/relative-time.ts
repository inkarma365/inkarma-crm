/** "adesso", "3 min fa", "2 ore fa", "5 giorni fa" (a time in the future counts as "adesso"). */
export function relativeTime(at: Date, now: Date): string {
  const s = Math.max(0, Math.floor((now.getTime() - at.getTime()) / 1000));
  if (s < 45) return "adesso";
  const min = Math.round(s / 60);
  if (min < 60) return `${min} min fa`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} ${h === 1 ? "ora" : "ore"} fa`;
  const d = Math.round(h / 24);
  return `${d} ${d === 1 ? "giorno" : "giorni"} fa`;
}
