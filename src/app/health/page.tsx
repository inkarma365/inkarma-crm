import { CircleAlert, CircleCheck, CircleDot, TriangleAlert, type LucideIcon } from "lucide-react";
import type { Metadata } from "next";
import { getDb } from "@/db/client";
import { CERT_WARN_DAYS, formatMinutes, type HealthState } from "@/domain/health";
import { CUSTOMER_PAGE_METADATA } from "@/lib/customer-page-metadata";
import { formatDateTime, formatTime } from "@/lib/format";
import { getSessionUser } from "@/lib/session";
import { getAdminDetails, getPublicHealthCached, type AdminCheckDetail, type PublicTarget } from "@/server/health";
import { AutoRefresh } from "./auto-refresh";
import css from "./health.module.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  ...CUSTOMER_PAGE_METADATA,
  title: "Stato dei servizi inKarma",
  description: "Lo stato dei server e dei servizi di inKarma, aggiornato ogni minuto.",
  robots: { index: false, follow: false },
};

type Tone = HealthState | "unknown";

const ICON: Record<Tone, LucideIcon> = { up: CircleCheck, degraded: TriangleAlert, down: CircleAlert, unknown: CircleDot };
const STATE_LABEL: Record<Tone, string> = {
  up: "Operativo",
  degraded: "Con problemi",
  down: "Non raggiungibile",
  unknown: "Nessun dato",
};
const BANNER: Record<Tone, string> = {
  up: "Tutti i servizi funzionano",
  degraded: "Alcuni servizi hanno problemi",
  down: "Disservizio in corso",
  unknown: "In attesa dei primi controlli",
};

const percent = (value: number | null) => (value === null ? "—" : `${value.toLocaleString("it-IT", { maximumFractionDigits: 2 })}%`);

function Badge({ tone, children }: { tone: Tone; children: string }) {
  const Icon = ICON[tone];
  return (
    <span className={css.badge}>
      <Icon aria-hidden="true" className={`${css.icon} ${css[tone]}`} />
      {children}
    </span>
  );
}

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

function Timeline({ target }: { target: PublicTarget }) {
  return (
    <div>
      {/* one summary for screen readers instead of 96 bars; the bars keep a hover tooltip */}
      <div role="img" aria-label={timelineSummary(target)} className={css.timeline}>
        {target.timeline.map((bucket) => {
          const tone: Tone = bucket.state ?? "unknown";
          const text = `${formatDateTime(bucket.start)}: ${bucket.state ? STATE_LABEL[tone] : "Nessun dato"}`;
          return <span key={bucket.start} aria-hidden="true" title={text} className={`${css.bar} ${bucket.state ? css[tone] : ""}`} />;
        })}
      </div>
      <div className={css.axis} aria-hidden="true">
        <span>24 ore fa</span>
        <span>ora</span>
      </div>
    </div>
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

function TargetCard({ target, details }: { target: PublicTarget; details?: AdminCheckDetail[] }) {
  const tone: Tone = target.state ?? "unknown";
  const titleId = `target-${target.id}`;
  const certLow = target.certDaysLeft !== null && target.certDaysLeft < CERT_WARN_DAYS;
  return (
    <section aria-labelledby={titleId} className={css.card}>
      <div className={css.cardHead}>
        <div style={{ minWidth: 0 }}>
          <h2 id={titleId} className={css.cardTitle}>{target.label}</h2>
          {target.host && <p className={css.host}>{target.host}</p>}
        </div>
        <Badge tone={tone}>{target.stale ? "Dati non aggiornati" : STATE_LABEL[tone]}</Badge>
      </div>

      {target.checks.length > 0 && (
        <ul className={css.checks}>
          {target.checks.map((c) => (
            <li key={c.key} className={css.check}>
              <span className={css.checkName}>
                {c.ok ? <CircleCheck aria-hidden="true" className={`${css.icon} ${css.up}`} /> : <CircleAlert aria-hidden="true" className={`${css.icon} ${css.down}`} />}
                {c.label}
              </span>
              <span className={css.muted}>{c.ok ? `Ok${c.latencyMs === null ? "" : ` · ${c.latencyMs} ms`}` : "Non risponde"}</span>
            </li>
          ))}
        </ul>
      )}

      <dl className={css.stats}>
        <div className={css.stat}>
          <dt>Disponibilità 24 ore</dt>
          <dd>{percent(target.uptime24h)}</dd>
        </div>
        <div className={css.stat}>
          <dt>Disponibilità 7 giorni</dt>
          <dd>{percent(target.uptime7d)}</dd>
        </div>
        <div className={css.stat}>
          <dt>Certificato</dt>
          <dd>
            {target.certDaysLeft === null ? "—" : target.certDaysLeft < 0 ? "Scaduto" : `${target.certDaysLeft} giorni`}
            {certLow && <span className={css.muted} style={{ fontSize: "0.75rem", fontWeight: 400 }}> (in scadenza)</span>}
          </dd>
        </div>
      </dl>

      <Timeline target={target} />

      <div>
        <h3 className={css.sectionTitle}>Incidenti degli ultimi 7 giorni</h3>
        {target.incidents.length === 0 ? (
          <p className={css.muted} style={{ margin: 0 }}>Nessun incidente.</p>
        ) : (
          <ul className={css.incidents}>
            {target.incidents.map((i) => (
              <li key={i.start} className={css.incident}>
                <Badge tone={i.state}>{i.state === "down" ? "Non raggiungibile" : "Con problemi"}</Badge>
                <span>
                  {i.end ? `Dal ${formatDateTime(i.start)} al ${formatDateTime(i.end)}` : `In corso dal ${formatDateTime(i.start)}`}
                </span>
                <span className={css.muted}>{formatMinutes(i.minutes)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {details && details.length > 0 && <Details rows={details} />}
    </section>
  );
}

export default async function HealthPage() {
  const db = getDb();
  const data = getPublicHealthCached(db, new Date());
  const admin = (await getSessionUser())?.role === "admin";
  const details = admin ? getAdminDetails(db) : {};
  const tone: Tone = data.overall ?? "unknown";
  const Icon = ICON[tone];

  return (
    <div className={css.root}>
      <AutoRefresh />
      <main className={css.page}>
        <header>
          <p className={css.brand}>inKarma</p>
          <h1 className={css.title}>Stato dei servizi inKarma</h1>
          <p className={css.sub}>Server di posta, cloud e hosting, controllati di continuo.</p>
        </header>

        <section aria-label="Stato complessivo" className={`${css.card} ${css.banner}`}>
          <Icon aria-hidden="true" className={`${css.bannerIcon} ${css[tone]}`} />
          <p role="status" className={css.bannerText}>
            {data.targets.length === 0
              ? "Nessun servizio monitorato"
              : tone === "unknown" && data.targets.some((t) => t.stale)
                ? "Dati non aggiornati: i controlli sono fermi"
                : BANNER[tone]}
          </p>
        </section>

        {data.targets.map((t) => (
          <TargetCard key={t.id} target={t} details={details[t.id]} />
        ))}

        <p className={css.legend}>Verde operativo, giallo con problemi, rosso non raggiungibile, grigio nessun dato.</p>
        <p className={css.footer}>
          {data.lastCheckAt ? `Ultimo controllo alle ${formatTime(data.lastCheckAt)}` : "Nessun controllo eseguito"} · si aggiorna da solo ogni minuto
        </p>
      </main>
    </div>
  );
}
