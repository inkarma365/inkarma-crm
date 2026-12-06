import { formatTime } from "@/lib/format";
import type { HealthState } from "@/domain/health";
import type { PublicHealth } from "@/server/health";

export type Verdict = { tone: HealthState | null; sentence: string; sub: string | null };

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** The one sentence the page is about; rules in the order of the design brief. */
export function verdictOf(data: PublicHealth): Verdict {
  const { counts } = data;
  const total = data.targets.length;
  const known = counts.up + counts.degraded + counts.down;
  if (total === 0) return { tone: null, sentence: "Nessun servizio monitorato", sub: "Gli amministratori non hanno ancora aggiunto server." };
  if (known === 0) {
    if (data.targets.some((t) => t.stale)) {
      return {
        tone: null,
        sentence: "Dati non aggiornati: i controlli sono fermi",
        sub: data.lastCheckAt ? `Ultimo controllo alle ${formatTime(data.lastCheckAt)}.` : null,
      };
    }
    return { tone: null, sentence: "In attesa dei primi controlli", sub: null };
  }
  if (counts.down > 0) {
    const sick = counts.degraded > 0 ? `, ${counts.degraded} con problemi` : "";
    return {
      tone: "down",
      sentence: "Disservizio in corso",
      sub: `${counts.down} server su ${total} ${plural(counts.down, "non raggiungibile", "non raggiungibili")}${sick}.`,
    };
  }
  if (counts.degraded > 0) {
    return { tone: "degraded", sentence: "Alcuni servizi hanno problemi", sub: `${counts.degraded} server su ${total} con problemi.` };
  }
  if (counts.unknown > 0) {
    return {
      tone: "degraded",
      sentence: "Alcuni servizi non hanno dati recenti",
      sub: `${counts.up} server su ${total} ${plural(counts.up, "operativo", "operativi")}, ${counts.unknown} senza dati recenti.`,
    };
  }
  return { tone: "up", sentence: "Tutti i servizi funzionano", sub: `${total} server su ${total} ${plural(total, "operativo", "operativi")}.` };
}

