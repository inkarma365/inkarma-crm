import { Document, Link, Page, renderToBuffer, Text, View } from "@react-pdf/renderer";
import type { ReactNode } from "react";
import { quoteBreakdown } from "@/domain/quote-totals";
import { formatDate } from "@/lib/format";
import type { QuotePdfData } from "@/server/quote-link";
import { registerFonts } from "./fonts";
import { Letterhead } from "./letterhead";
import { Conditions } from "./receipt";
import { base, INK, mm, MUTED, RULE, SHADE, semibold } from "./styles";

const PAGE_H = 297;
const MARGIN_X = 18;
const MARGIN_TOP = 13;
const FOOTER_TOP = PAGE_H - 12; // see receipt.tsx: `top`, not `bottom`, on fixed nodes
const FLOW_BOTTOM = 18;

const label = { ...semibold, fontSize: 6.8, letterSpacing: 0.7, color: MUTED, textTransform: "uppercase" as const };

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={{ marginTop: mm(6) }}>
      <Text style={{ ...label, marginBottom: 3 }} minPresenceAhead={mm(12)}>
        {title}
      </Text>
      {children}
    </View>
  );
}

function Footer({ data }: { data: QuotePdfData }) {
  const c = data.company;
  const legal = [c.legalName || c.name, c.address, c.vat && `P.IVA ${c.vat}`, c.rea && `REA ${c.rea}`].filter(Boolean).join(" · ");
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
        fontSize: 7,
        color: MUTED,
      }}
    >
      <Text style={{ flex: 1, paddingRight: mm(4) }}>{legal}</Text>
      <Text render={({ pageNumber, totalPages }) => `Pagina ${pageNumber} di ${totalPages}`} />
    </View>
  );
}

export function QuoteDocument({ data }: { data: QuotePdfData }) {
  const c = data.customer;
  const bd = quoteBreakdown(data.amountCents, data.customerKind, data.vatRate);
  return (
    <Document
      title={`Preventivo ${data.number}`}
      author={data.company.name}
      creator="inKarma CRM"
      producer="inKarma CRM"
      language="it-IT"
    >
      <Page
        size="A4"
        style={{
          ...base,
          fontSize: 9.5,
          lineHeight: 1.4,
          paddingTop: mm(MARGIN_TOP),
          paddingBottom: mm(FLOW_BOTTOM),
          paddingHorizontal: mm(MARGIN_X),
        }}
      >
        <View style={{ borderBottomWidth: 1, borderBottomColor: INK, paddingBottom: mm(3) }}>
          <Letterhead company={data.company} logo={data.logo} />
        </View>

        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", marginTop: mm(8) }}>
          <Text style={{ ...semibold, fontSize: 20, letterSpacing: 0.6 }}>PREVENTIVO</Text>
          <View style={{ alignItems: "flex-end" }}>
            <Text style={{ ...semibold, fontSize: 10.5 }}>n. {data.number}</Text>
            <Text style={{ fontSize: 8.5, color: MUTED }}>Data: {formatDate(data.sentAt)}</Text>
            {data.validUntil ? <Text style={{ fontSize: 8.5, color: MUTED }}>Offerta valida fino al {formatDate(data.validUntil)}</Text> : null}
          </View>
        </View>

        <Block title="Spett.le">
          <Text style={{ ...semibold, fontSize: 11 }}>{c.name}</Text>
          {c.address ? <Text>{c.address}</Text> : null}
          {c.taxCode ? <Text style={{ color: MUTED }}>P.IVA / C.F. {c.taxCode}</Text> : null}
        </Block>

        <Block title="Oggetto">
          <Text style={{ ...semibold, fontSize: 11 }}>{data.title}</Text>
        </Block>

        <Block title="Descrizione">
          <Text>{data.description}</Text>
        </Block>

        <View wrap={false} style={{ marginTop: mm(8), backgroundColor: SHADE, padding: mm(4) }}>
          <Text style={label}>Totale</Text>
          <Text style={{ ...semibold, fontSize: 22, lineHeight: 1.2 }}>
            {bd.headline}
            {bd.headlineNote ? <Text style={{ fontSize: 10, color: MUTED }}> {bd.headlineNote}</Text> : null}
          </Text>
          {bd.rows.map((r, i) => (
            <View
              key={r.label}
              style={{ flexDirection: "row", justifyContent: "space-between", width: mm(60), marginTop: i === 0 ? 4 : 1, fontSize: 9, ...(i === bd.rows.length - 1 ? semibold : {}) }}
            >
              <Text>{r.label}</Text>
              <Text>{r.value}</Text>
            </View>
          ))}
          {data.amountNote ? <Text style={{ fontSize: 8.5, color: MUTED }}>{data.amountNote}</Text> : null}
        </View>

        <View wrap={false} style={{ marginTop: mm(6), borderWidth: 0.75, borderColor: INK, padding: mm(3.5) }}>
          <Text style={{ ...semibold, fontSize: 9.5 }}>Visualizza e rispondi online</Text>
          <Text style={{ fontSize: 8.5, color: MUTED, marginTop: 1 }}>
            Può leggere il preventivo, scaricarlo e approvarlo o rifiutarlo da questo indirizzo:
          </Text>
          <Link src={data.url} style={{ fontSize: 8.5, color: INK, marginTop: 2 }}>
            {data.url}
          </Link>
        </View>

        {data.conditions ? (
          <View break>
            <Conditions text={data.conditions} />
          </View>
        ) : null}

        <Footer data={data} />
      </Page>
    </Document>
  );
}

/** A4 quote on the company letterhead (`loadQuotePdfData`). */
export async function renderQuotePdf(data: QuotePdfData): Promise<Buffer> {
  registerFonts();
  return renderToBuffer(<QuoteDocument data={data} />);
}
