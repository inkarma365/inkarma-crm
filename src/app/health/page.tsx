import { Check, X } from "lucide-react";
import type { Metadata } from "next";
import type { CSSProperties } from "react";
import { Wordmark } from "@/components/brand/wordmark";
import { getDb } from "@/db/client";
import { CERT_WARN_DAYS, formatMinutes, nonUpRuns, type HealthState, type StateRun } from "@/domain/health";
import { CUSTOMER_PAGE_METADATA } from "@/lib/customer-page-metadata";
import { formatDateTime, formatTime } from "@/lib/format";
import { getSessionUser } from "@/lib/session";
import {
  getAdminDetails, getPublicHealthCached, type AdminCheckDetail, type PublicHealth, type PublicTarget,
} from "@/server/health";
import { AutoRefresh } from "./auto-refresh";
import { verdictOf } from "./verdict";
import css from "./health.module.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  ...CUSTOMER_PAGE_METADATA,
  title: "Stato dei servizi inKarma",
  description: "Lo stato dei server e dei servizi di inKarma, aggiornato ogni minuto.",
  robots: { index: false, follow: false },
};

type Tone = HealthState | "unknown";

const STATE_LABEL: Record<Tone, string> = {
  up: "Operativo",
  degraded: "Con problemi",
  down: "Non raggiungibile",
  unknown: "Nessun dato",
};
const RUN_LABEL: Record<StateRun["state"], string> = { degraded: "con problemi", down: "non raggiungibile", none: "nessun dato" };

const percent = (value: number | null) => (value === null ? "—" : `${value.toLocaleString("it-IT", { maximumFractionDigits: 2 })}%`);
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

// ── Verdict ───────────────────────────────────────────────────────────────────────────────────

function VerdictBlock({ data }: { data: PublicHealth }) {
  const v = verdictOf(data);
  return (
    <div className={css.verdict}>
      {v.tone && <span aria-hidden="true" className={`${css.dot} ${css[v.tone]}`} />}
      <div>
        <p role="status" className={css.verdictText}>{v.sentence}</p>
        {v.sub && <p className={css.verdictSub}>{v.sub}</p>}
      </div>
    </div>
  );
}

// ── Matrix of the last 24 hours ───────────────────────────────────────────────────────────────

/** "Ultime 24 ore di Posta: 2 con problemi, 1 non raggiungibile, su 90 periodi di 15 minuti". */
function timelineSummary(target: PublicTarget): string {
  const count = (state: HealthState) => target.timeline.filter((b) => b.state === state).length;
  const [degraded, down] = [count("degraded"), count("down")];
  const known = target.timeline.filter((b) => b.state).length;
  const head = `Ultime 24 ore di ${target.label}`;
  if (known === 0) return `${head}: nessun dato`;
  if (degraded + down === 0) return `${head}: sempre operativo`;
  const parts = [degraded && `${degraded} con problemi`, down && `${down} non raggiungibile`].filter(Boolean).join(", ");
  return `${head}: ${parts}, su ${known} periodi di 15 minuti`;
}

function MatrixRow({ target }: { target: PublicTarget }) {
  const runs = nonUpRuns(target.timeline.map((b) => ({ start: Date.parse(b.start), state: b.state })));
  const last = target.timeline.length - 1;
  return (
    <div className={css.row}>
      <span className={css.label} title={target.label}>{target.label}</span>
      <span className={css.uptime}>{percent(target.uptime24h)}</span>
      <div className={css.stripCell}>
        {/* one summary for screen readers instead of 96 cells; the cells keep a hover tooltip */}
        <div role="img" aria-label={timelineSummary(target)} className={css.strip}>
          {target.timeline.map((bucket, i) => {
            const tone: Tone = bucket.state ?? "unknown";
            const text = `${formatDateTime(bucket.start)}: ${STATE_LABEL[tone]}`;
            // key by position: a refresh updates the cells in place and never replays the entrance
            return (
              <span
                key={i}
                aria-hidden="true"
                title={text}
                style={{ "--i": i } as CSSProperties}
                className={`${css.cell} ${bucket.state ? css[tone] : ""} ${i === last ? css.live : ""}`}
              />
            );
          })}
        </div>
        {runs.length > 0 && (
          <ul className={css.sr}>
            {runs.map((r) => (
              <li key={r.start}>{`Dalle ${formatTime(new Date(r.start))} alle ${formatTime(new Date(r.end))}: ${RUN_LABEL[r.state]}`}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function Matrix({ targets }: { targets: PublicTarget[] }) {
  return (
    <section className={css.section} aria-labelledby="health-matrix">
      <h2 id="health-matrix" className={css.heading}>Ultime 24 ore</h2>
      <div className={`${css.panel} ${css.matrix}`}>
        {targets.map((t) => <MatrixRow key={t.id} target={t} />)}
        <div className={css.axis} aria-hidden="true">
          <div className={css.axisLabels}>
            <span>24 ore fa</span>
            <span className={css.axisMid}>12 ore fa</span>
            <span>ora</span>
          </div>
        </div>
      </div>
    </section>
  );
}

// ── Servers ───────────────────────────────────────────────────────────────────────────────────

function Pill({ tone, children }: { tone: Tone; children: string }) {
  return (
    <span className={`${css.pill} ${css[tone]}`}>
      {children}
    </span>
  );
}

function Details({ rows }: { rows: AdminCheckDetail[] }) {
  return (
    <details className={css.details}>
      <summary>Dettagli tecnici (solo amministratori)</summary>
      <pre>
        {rows
          .map((r) => `${r.label}: ${r.ok ? "ok" : "errore"}${r.latencyMs === null ? "" : ` · ${r.latencyMs} ms`}${r.certDaysLeft === null ? "" : ` · certificato ${r.certDaysLeft} g`}${r.detail ? ` · ${r.detail}` : ""}`)
          .join("\n")}
      </pre>
    </details>
  );
}

function CertText({ days }: { days: number }) {
  if (days < 0) return <span className={css.badText}>Certificato scaduto</span>;
  if (days < CERT_WARN_DAYS) {
    return <span className={css.warnText}>{days === 0 ? "Il certificato scade oggi" : `Certificato in scadenza tra ${days} ${plural(days, "giorno", "giorni")}`}</span>;
  }
  return <span>Certificato valido ancora {days} giorni</span>;
}

function ServerRow({ target, details }: { target: PublicTarget; details?: AdminCheckDetail[] }) {
  const tone: Tone = target.state ?? "unknown";
  const titleId = `target-${target.id}`;
  return (
    <section aria-labelledby={titleId} className={css.server}>
      <div className={css.serverHead}>
        <h3 id={titleId} className={css.name}>{target.label}</h3>
        <Pill tone={tone}>{target.stale ? "Dati non aggiornati" : STATE_LABEL[tone]}</Pill>
      </div>
      {target.host && <p className={`${css.host} ${css.small}`}>{target.host}</p>}

      {target.checks.length > 0 && (
        <ul className={css.checks}>
          {target.checks.map((c) => (
            <li key={c.key} className={css.check}>
              {c.ok
                ? <Check aria-hidden="true" className={`${css.checkIcon} ${css.up}`} />
                : <X aria-hidden="true" className={`${css.checkIcon} ${css.down}`} />}
              <span>
                {c.label}
                {!c.ok && <span className={css.sr}> non funziona</span>}
              </span>
              <span className={`${css.small} ${css.latency}`}>{c.ok ? (c.latencyMs === null ? "" : `${c.latencyMs} ms`) : "non risponde"}</span>
            </li>
          ))}
        </ul>
      )}

      {(target.uptime7d !== null || target.certDaysLeft !== null) && (
        <p className={css.meta}>
          {target.uptime7d !== null && <span>Disponibilità 7 giorni {percent(target.uptime7d)}</span>}
          {target.certDaysLeft !== null && <CertText days={target.certDaysLeft} />}
        </p>
      )}

      <h4 className={css.incidentsTitle}>Incidenti degli ultimi 7 giorni</h4>
      {target.incidents.length === 0 ? (
        <p className={css.none}>Nessun incidente.</p>
      ) : (
        <ul className={css.incidents}>
          {target.incidents.map((i) => (
            <li key={i.start} className={css.incident}>
              <Pill tone={i.state}>{STATE_LABEL[i.state]}</Pill>
              <span>{i.end ? `Dal ${formatDateTime(i.start)} al ${formatDateTime(i.end)}` : `In corso dal ${formatDateTime(i.start)}`}</span>
              <span className={css.small}>{formatMinutes(i.minutes)}</span>
            </li>
          ))}
        </ul>
      )}

      {details && details.length > 0 && <Details rows={details} />}
    </section>
  );
}

function Servers({ targets, details }: { targets: PublicTarget[]; details: Record<string, AdminCheckDetail[]> }) {
  return (
    <section className={css.section} aria-labelledby="health-servers">
      <h2 id="health-servers" className={css.heading}>Server</h2>
      <div className={css.panel}>
        {targets.map((t) => <ServerRow key={t.id} target={t} details={details[t.id]} />)}
      </div>
    </section>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────────────────────

const LEGEND: Tone[] = ["up", "degraded", "down", "unknown"];

export default async function HealthPage() {
  const db = getDb();
  const data = getPublicHealthCached(db, new Date());
  const admin = (await getSessionUser())?.role === "admin";
  const details = admin ? getAdminDetails(db) : {};

  return (
    <div className={css.root} data-testid="health-root">
      <AutoRefresh />
      <main className={css.page}>
        <header className={css.topbar}>
          <p className={css.brand}>
            {/* eslint-disable-next-line @next/next/no-img-element -- static SVG mark */}
            <img src="/icons/mark.svg" alt="" width={20} height={22} className={css.mark} />
            <Wordmark className={css.wordmark} />
          </p>
          <p className={css.checked}>
            {data.lastCheckAt ? `Ultimo controllo alle ${formatTime(data.lastCheckAt)}` : "Nessun controllo eseguito"}
          </p>
          <h1 className={css.title}>Stato dei servizi inKarma</h1>
        </header>

        <VerdictBlock data={data} />

        {data.targets.length > 0 && (
          <>
            <Matrix targets={data.targets} />
            <Servers targets={data.targets} details={details} />
          </>
        )}

        <footer className={`${css.footer} ${css.small}`}>
          {data.targets.length > 0 && (
            <ul className={css.legend}>
              {LEGEND.map((tone) => (
                <li key={tone}>
                  <span aria-hidden="true" className={`${css.swatch} ${css[tone]}`} />
                  {STATE_LABEL[tone]}
                </li>
              ))}
            </ul>
          )}
          <p>La pagina si aggiorna da sola ogni minuto.</p>
        </footer>
      </main>
    </div>
  );
}
