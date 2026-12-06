import { Circle, Document, Image, Page, Path, renderToBuffer, Svg, Text, View } from "@react-pdf/renderer";
import type { ReactNode } from "react";
import type { Db } from "@/db/client";
import { DECLARATION, type ReceiptCopies } from "@/domain/documents";
import { formatDate, formatEuro, formatWhen } from "@/lib/format";
import { requirePublicBaseUrl } from "@/server/deps";
import { loadProjectSheetData, type ProjectSheetData } from "@/server/documents";
import { UserError } from "@/server/errors";
import { registerFonts } from "./fonts";
import { QrCode } from "./qr";
import { base, FAINT, INK, mm, MUTED, RULE, semibold } from "./styles";

type Copy = "cliente" | "laboratorio";
const COPY_LABEL: Record<Copy, string> = { cliente: "Copia cliente", laboratorio: "Copia azienda" };

export { DECLARATION };
export const STUB_TITLE = "Segua l'avanzamento del progetto";

/**
 * A4 in mm. The fixed footer is positioned with `top`: react-pdf 4.9 misplaces `bottom` on fixed
 * nodes (it measured from the whole flow height and the footer landed off the page).
 */
const PAGE_H = 297;
const MARGIN_X = 15;
const MARGIN_TOP = 11;
const FOOTER_TOP = PAGE_H - 11; // footer rule 11 mm from the bottom edge
const FLOW_BOTTOM = 14; // flow content ends 14 mm from the bottom edge
const STUB_H = 36; // cut-out stub, from its dashed line down
const STUB_GAP = 2;

const S = {
  page: {
    ...base,
    fontSize: 8.5,
    lineHeight: 1.32,
    paddingTop: mm(MARGIN_TOP),
    paddingBottom: mm(FLOW_BOTTOM),
    paddingHorizontal: mm(MARGIN_X),
    flexDirection: "column" as const,
  },
  label: {
    ...semibold,
    fontSize: 6.8,
    letterSpacing: 0.7,
    color: MUTED,
    textTransform: "uppercase" as const,
  },
  sectionTitle: {
    ...semibold,
    fontSize: 6.8,
    letterSpacing: 0.7,
    color: MUTED,
    textTransform: "uppercase" as const,
    borderBottomWidth: 0.5,
    borderBottomColor: RULE,
    paddingBottom: 2,
    marginBottom: 4,
  },
};

function Section({ title, children, style }: { title: string; children: ReactNode; style?: object }) {
  return (
    <View style={{ marginTop: mm(2.7), ...style }}>
      <Text style={S.sectionTitle} minPresenceAhead={mm(10)}>
        {title}
      </Text>
      {children}
    </View>
  );
}

/** Label / value line; skipped when the value is empty. */
function Field({ label, value, labelWidth = mm(23) }: { label: string; value: ReactNode; labelWidth?: number }) {
  if (value === null || value === undefined || value === "") return null;
  return (
    <View style={{ flexDirection: "row", marginBottom: 1 }}>
      <Text style={{ width: labelWidth, color: MUTED }}>{label}</Text>
      <Text style={{ flex: 1 }}>{value}</Text>
    </View>
  );
}

function Header({ data }: { data: ProjectSheetData }) {
  const c = data.company;
  const muted = { fontSize: 7.5, color: MUTED, lineHeight: 1.4 };
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", borderBottomWidth: 1, borderBottomColor: INK, paddingBottom: mm(2.5) }}>
      <View style={{ flex: 1, paddingRight: mm(6) }}>
        <Text style={{ ...semibold, fontSize: 15, lineHeight: 1.1, marginBottom: 2 }}>{c.name}</Text>
        <Text style={muted}>{[c.legalName, c.address].filter(Boolean).join(" · ")}</Text>
        <Text style={muted}>
          {[c.vat && `P.IVA ${c.vat}`, c.rea && `REA ${c.rea}`, c.pec && `PEC ${c.pec}`].filter(Boolean).join(" · ")}
        </Text>
        <Text style={muted}>
          {[c.phone && `Tel. ${c.phone}`, c.email, c.website?.replace(/^https?:\/\//, "")].filter(Boolean).join(" · ")}
        </Text>
      </View>
      <View style={{ alignItems: "flex-end" }}>
        <Text style={S.label}>Progetto</Text>
        <Text style={{ ...semibold, fontSize: 17, lineHeight: 1.15, letterSpacing: 0.3 }}>{data.job.code}</Text>
        <Text style={{ fontSize: 8, color: MUTED, marginTop: 2 }}>Aperto il {formatDate(data.job.createdAt)}</Text>
      </View>
    </View>
  );
}

function CustomerAndProject({ data }: { data: ProjectSheetData }) {
  const { customer: c, job: j } = data;
  const company = c.kind === "azienda" && c.companyName;
  return (
    <View style={{ flexDirection: "row", gap: mm(8) }}>
      <Section title="Cliente" style={{ flex: 1 }}>
        <Text style={{ ...semibold, fontSize: 9.5, marginBottom: 1 }}>{company ? c.companyName : c.name}</Text>
        {company ? <Field label="Referente" value={c.name} /> : null}
        <Field label={company ? "P.IVA / C.F." : "Codice fiscale"} value={c.taxCode} />
        <Field label="Telefono" value={c.phone} />
        <Field label="Email" value={c.email} />
        <Field label="Indirizzo" value={c.address} />
      </Section>
      <Section title="Progetto" style={{ flex: 1 }}>
        <Field label="Linea" value={j.workspaceLabel} />
        <Field label="Tipo" value={j.typeLabel} />
        <Field label="Urgenza" value={j.urgency} />
        <Field label="Consegna prevista" value={j.deadlineLabel} />
        <Field label="Dominio" value={data.domain} />
        <Field label="Referente" value={j.createdBy} />
      </Section>
    </View>
  );
}

function Brief({ data }: { data: ProjectSheetData }) {
  return (
    <Section title="Brief">
      <Text style={{ ...semibold, fontSize: 10, marginBottom: 1.5 }}>{data.job.title}</Text>
      <Text>{data.job.description}</Text>
    </Section>
  );
}

function Proposal({ data }: { data: ProjectSheetData }) {
  const q = data.quote;
  if (!q) return null;
  const answer = q.response
    ? `${q.response.decision === "approvato" ? "Approvata" : "Rifiutata"} il ${formatDate(q.response.at)}`
    : "In attesa di risposta";
  return (
    <Section title={q.version > 1 ? `Proposta (versione ${q.version})` : "Proposta"}>
      <View style={{ flexDirection: "row", gap: mm(8) }}>
        <View style={{ flex: 1 }}>
          <Field label="Importo" value={`${formatEuro(q.amountCents)} + IVA`} />
          <Field label="Inviata il" value={q.sentAt ? formatDate(q.sentAt) : null} />
        </View>
        <View style={{ flex: 1 }}>
          <Field label="Esito" value={answer} />
        </View>
      </View>
      {q.description ? <Text style={{ marginTop: 1.5 }}>{q.description}</Text> : null}
    </Section>
  );
}

const NUMBERED = /^(\d+\.\s+[^.\n]{1,80}\.)\s+([\s\S]*)$/;
const isHeading = (p: string) => p.length < 90 && /\p{Lu}/u.test(p) && !/\p{Ll}/u.test(p);

function Paragraph({ text }: { text: string }) {
  const style = { marginBottom: 2.6 };
  if (isHeading(text)) return <Text style={{ ...style, ...semibold, letterSpacing: 0.3 }}>{text}</Text>;
  const m = NUMBERED.exec(text);
  if (!m) return <Text style={style}>{text}</Text>;
  return (
    <Text style={style}>
      <Text style={semibold}>{m[1]}</Text> {m[2]}
    </Text>
  );
}

/** Leading unnumbered paragraphs (draft notice, title) full width; the rest in two balanced columns. */
function Conditions({ text }: { text: string }) {
  const paras = text
    .split(/\n\s*\n/)
    .map((p) => p.trim().replace(/[ \t]*\n[ \t]*/g, " "))
    .filter(Boolean);
  const firstNumbered = paras.findIndex((p) => NUMBERED.test(p));
  const lead = firstNumbered > 0 ? paras.slice(0, firstNumbered) : [];
  const body = firstNumbered > 0 ? paras.slice(firstNumbered) : paras;
  const total = body.reduce((n, p) => n + p.length + 60, 0);
  let acc = 0;
  let split = body.length;
  for (let i = 0; i < body.length; i++) {
    acc += body[i].length + 60;
    if (acc >= total / 2) {
      // put paragraph i on the left only if that keeps the columns closer
      split = acc - total / 2 < body[i].length / 2 ? i + 1 : i;
      break;
    }
  }
  const col = { flex: 1 };
  return (
    <Section title="Condizioni di servizio">
      {/* 7.35 pt: keeps a full brief, the proposal and the default conditions on one page */}
      <View style={{ fontSize: 7.35, lineHeight: 1.28, color: "#222222" }}>
        {lead.map((p, i) => (
          <Paragraph key={`l${i}`} text={p} />
        ))}
        <View style={{ flexDirection: "row", gap: mm(6) }}>
          <View style={col}>
            {body.slice(0, split).map((p, i) => (
              <Paragraph key={`a${i}`} text={p} />
            ))}
          </View>
          <View style={col}>
            {body.slice(split).map((p, i) => (
              <Paragraph key={`b${i}`} text={p} />
            ))}
          </View>
        </View>
      </View>
    </Section>
  );
}

const SIGNATURE_IMAGE = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/;

function SignatureBox({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <View style={{ flex: 1 }}>
      <View style={{ height: mm(13), justifyContent: "flex-end", borderBottomWidth: 0.75, borderBottomColor: INK }}>{children}</View>
      <Text style={{ fontSize: 7.5, color: MUTED, marginTop: 2 }}>{label}</Text>
    </View>
  );
}

/** How the drawn signature was given: the box label suffix and the sentence beside the image. */
const DRAWN_TEXT = { schermo: "sullo schermo", link: "online" } as const;

/**
 * Declaration + signatures, never split across pages.
 * - schermo / link (`signature.dataUrl`): the image with name and time ("firmato sullo schermo" /
 *   "firmato online");
 * - carta: blank line left free for the pen, the label adds "Firmato su carta il <data>";
 * - not signed yet: blank lines.
 */
function Signatures({ data, printedAt }: { data: ProjectSheetData; printedAt: Date }) {
  const sig = data.job.signature;
  const drawn = sig && sig.mode !== "carta" && sig.dataUrl && SIGNATURE_IMAGE.test(sig.dataUrl) ? sig : null;
  const how = drawn ? DRAWN_TEXT[drawn.mode === "link" ? "link" : "schermo"] : null;
  const paper = sig?.mode === "carta" ? sig : null;
  // the date the declaration was signed; not signed yet → the day this sheet is printed
  const signedOn = sig ? new Date(sig.signedAt) : printedAt;
  return (
    <View wrap={false} style={{ marginTop: mm(2.2) }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end" }}>
        <Text style={{ ...semibold, fontSize: 8.5, flex: 1 }}>{DECLARATION}.</Text>
        <Text style={{ fontSize: 8, color: MUTED }}>Data: {formatDate(signedOn)}</Text>
      </View>
      <View style={{ flexDirection: "row", gap: mm(14) }}>
        <SignatureBox
          label={
            drawn
              ? `Firma del cliente — firmato ${how}`
              : paper
                ? `Firma del cliente — Firmato su carta il ${formatDate(new Date(paper.signedAt))}`
                : "Firma del cliente"
          }
        >
          {drawn ? (
            <View style={{ flexDirection: "row", alignItems: "flex-end", gap: mm(3) }}>
              {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image, not an <img> */}
              <Image src={drawn.dataUrl!} style={{ height: mm(12.5), maxWidth: mm(45), objectFit: "contain" }} />
              <Text style={{ flex: 1, fontSize: 7, color: MUTED, paddingBottom: 2 }}>
                Firmato {how} da {drawn.name} il {formatWhen(new Date(drawn.signedAt))}
              </Text>
            </View>
          ) : null}
        </SignatureBox>
        <SignatureBox label={`Firma per ${data.company.name}`} />
      </View>
    </View>
  );
}

/** Lucide "scissors", stroked, pointing right along the cut line. */
function Scissors() {
  const stroke = { stroke: MUTED, strokeWidth: 1.8, fill: "none", strokeLinecap: "round" as const };
  return (
    <Svg width={11} height={11} viewBox="0 0 24 24">
      <Circle cx={6} cy={6} r={3} {...stroke} />
      <Circle cx={6} cy={18} r={3} {...stroke} />
      <Path d="M20 4 8.12 15.88" {...stroke} />
      <Path d="M14.47 14.48 20 20" {...stroke} />
      <Path d="M8.12 8.12 12 12" {...stroke} />
    </Svg>
  );
}

/** Customer copy only: cut-out stub with the code and the QR of the public status page. */
function Stub({ data }: { data: ProjectSheetData }) {
  const c = data.company;
  return (
    <View style={{ height: mm(STUB_H) }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <Scissors />
        <View style={{ flex: 1, borderTopWidth: 0.9, borderTopColor: FAINT, borderStyle: "dashed" }} />
        <Text style={{ fontSize: 6.5, color: FAINT }}>ritaglia e conserva</Text>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", paddingTop: mm(1.5), paddingLeft: mm(1) }}>
        <View style={{ flex: 1, paddingRight: mm(6) }}>
          <Text style={{ ...semibold, fontSize: 11 }}>{STUB_TITLE}</Text>
          <Text style={{ ...semibold, fontSize: 20, letterSpacing: 0.4, lineHeight: 1.2, marginTop: 2 }}>{data.job.code}</Text>
          <Text style={{ fontSize: 8.5, marginTop: mm(1.5), maxWidth: mm(105) }}>
            Inquadri il codice QR con la fotocamera del telefono: vedrà la fase del progetto e, quando pronta, la
            proposta da approvare.
          </Text>
          <Text style={{ fontSize: 7.5, color: MUTED, marginTop: mm(1.5) }}>
            Aperto il {formatDate(data.job.createdAt)} · {[c.name, c.phone, c.email].filter(Boolean).join(" · ")}
          </Text>
        </View>
        <QrCode text={data.publicUrl} symbolMm={26} />
      </View>
    </View>
  );
}

function Footer({ copy, code }: { copy: Copy; code: string }) {
  return (
    <View
      fixed
      style={{
        position: "absolute",
        top: mm(FOOTER_TOP),
        left: mm(MARGIN_X),
        right: mm(MARGIN_X),
        flexDirection: "row",
        justifyContent: "space-between",
        borderTopWidth: 0.5,
        borderTopColor: RULE,
        paddingTop: 3,
        fontSize: 7.5,
        color: MUTED,
      }}
    >
      <Text style={{ ...semibold, color: INK }}>{COPY_LABEL[copy]}</Text>
      <Text>{code} · Scheda progetto</Text>
      <Text render={({ subPageNumber, subPageTotalPages }) => `Pagina ${subPageNumber} di ${subPageTotalPages}`} />
    </View>
  );
}

function ReceiptCopy({ data, copy, printedAt }: { data: ProjectSheetData; copy: Copy; printedAt: Date }) {
  return (
    <Page size="A4" style={S.page}>
      <Header data={data} />
      <Text style={{ ...semibold, fontSize: 12.5, marginTop: mm(3) }}>
        Scheda progetto — {data.job.workspaceLabel}
      </Text>
      <CustomerAndProject data={data} />
      <Brief data={data} />
      <Proposal data={data} />
      <Conditions text={data.conditions} />
      {copy === "cliente" ? (
        // Signatures + stub: one unbreakable block that grows to the page end, so the stub sits at the
        // bottom and, if the copy must overflow, signatures and stub move to the last page together.
        <View wrap={false} style={{ flexGrow: 1, justifyContent: "space-between" }}>
          <Signatures data={data} printedAt={printedAt} />
          <View style={{ paddingTop: mm(STUB_GAP) }}>
            <Stub data={data} />
          </View>
        </View>
      ) : (
        <Signatures data={data} printedAt={printedAt} />
      )}
      <Footer copy={copy} code={data.job.code} />
    </Page>
  );
}

export function ReceiptDocument({
  data,
  copies,
  printedAt = new Date(),
}: {
  data: ProjectSheetData;
  copies: ReceiptCopies;
  printedAt?: Date;
}) {
  const list: Copy[] = copies === "entrambe" ? ["cliente", "laboratorio"] : [copies];
  return (
    <Document
      title={`Scheda progetto ${data.job.code}`}
      author={data.company.name}
      creator="inKarma CRM"
      producer="inKarma CRM"
      language="it-IT"
    >
      {list.map((copy) => (
        <ReceiptCopy key={copy} data={data} copy={copy} printedAt={printedAt} />
      ))}
    </Document>
  );
}

/**
 * A4 project sheet. `copies`: "cliente" (with the cut-out stub), "laboratorio" (the agency's copy), or both (customer
 * copy first). Throws UserError("Progetto non trovato") for an unknown job.
 */
export async function renderReceipt(
  db: Db,
  jobId: string,
  /**
   * `unsigned`: blank signature lines and the current conditions even when the job is signed (the
   * remote sign link email). Otherwise a signed sheet prints the conditions that were signed.
   */
  opts: { copies: ReceiptCopies; baseUrl?: string; now?: Date; unsigned?: boolean },
): Promise<Buffer> {
  const data = loadProjectSheetData(db, jobId, opts.baseUrl ?? requirePublicBaseUrl(), { unsigned: opts.unsigned });
  if (!data) throw new UserError("Progetto non trovato");
  registerFonts();
  return renderToBuffer(<ReceiptDocument data={data} copies={opts.copies} printedAt={opts.now ?? new Date()} />);
}
