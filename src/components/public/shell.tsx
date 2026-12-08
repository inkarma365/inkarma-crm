import { Globe, Mail, MapPin, Phone } from "lucide-react";
import type { ReactNode } from "react";
import { getDb } from "@/db/client";
import { getBrandLogo, logoUrl as brandLogoUrl } from "@/server/brand-logo";
import type { PublicJob } from "@/server/public-job";

type Company = PublicJob["company"];

const tel = (phone: string) => `tel:${phone.replace(/[^\d+]/g, "")}`;
const host = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/+$/, "");

/** Customer-facing pages (/s, /firma): no app shell, calm muted backdrop. */
export function PublicShell({ children }: { children: ReactNode }) {
  return <div className="flex min-h-svh flex-col bg-muted/50 dark:bg-background">{children}</div>;
}

/**
 * With the uploaded logo the header shows it (the name stays as the `alt`); without, the icon and
 * the name. `logoUrl`: `undefined` looks the logo up, `null` forces the text version.
 */
export function PublicHeader({ company, logoUrl }: { company: Pick<Company, "name" | "phone">; logoUrl?: string | null }) {
  const logo = logoUrl === undefined ? getBrandLogo(getDb()) : null;
  const src = logoUrl ?? (logo ? brandLogoUrl("", logo) : null);
  return (
    <header className="border-b bg-background pt-[env(safe-area-inset-top)]">
      <div className="mx-auto flex h-14 w-full max-w-2xl items-center justify-between gap-3 px-4">
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element -- public logo, immutable URL, no optimizer
          <img src={src} alt={company.name} className="h-8 w-auto max-w-[180px] object-contain" />
        ) : (
          <p className="flex items-center gap-2.5 font-semibold tracking-tight">
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Globe className="size-4" aria-hidden />
            </span>
            {company.name}
          </p>
        )}
        {company.phone && (
          <a
            href={tel(company.phone)}
            className="-mr-2 inline-flex min-h-11 items-center gap-2 rounded-md px-2 text-sm text-muted-foreground hover:text-foreground"
          >
            <Phone className="size-4" aria-hidden />
            <span className="sr-only sm:not-sr-only">{company.phone}</span>
            <span className="sm:hidden">Chiama</span>
          </a>
        )}
      </div>
    </header>
  );
}

/** Company contacts card; `code` is the reference the customer should quote. */
export function PublicContacts({ company, code }: { company: Company; code?: string }) {
  const rows = [
    company.phone && { icon: Phone, label: company.phone, href: tel(company.phone) },
    company.email && { icon: Mail, label: company.email, href: `mailto:${company.email}` },
    company.website && { icon: Globe, label: host(company.website), href: company.website },
    company.address && { icon: MapPin, label: company.address, href: null },
  ].filter(Boolean) as { icon: typeof Phone; label: string; href: string | null }[];
  return (
    <section aria-labelledby="contacts-title" className="rounded-xl border bg-card p-5 shadow-xs sm:p-6">
      <h2 id="contacts-title" className="text-base font-semibold">
        Contatti
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Per qualsiasi domanda ci scriva o ci chiami{code ? (
          <>
            {" "}
            indicando il codice <span className="font-mono font-medium text-foreground">{code}</span>
          </>
        ) : null}
        .
      </p>
      <ul className="mt-3 divide-y text-sm">
        {rows.map(({ icon: Icon, label, href }) => (
          <li key={label}>
            {href ? (
              <a
                href={href}
                {...(href.startsWith("http") ? { target: "_blank", rel: "noopener noreferrer" } : {})}
                className="flex min-h-11 items-center gap-3 py-2 underline-offset-4 hover:underline"
              >
                <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 break-words">{label}</span>
              </a>
            ) : (
              <p className="flex min-h-11 items-center gap-3 py-2">
                <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 break-words">{label}</span>
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function PublicFooter({ company }: { company: Pick<Company, "legalName" | "vat"> }) {
  return (
    <footer className="mx-auto w-full max-w-2xl px-4 pt-2 pb-[max(2rem,env(safe-area-inset-bottom))] text-xs leading-relaxed text-muted-foreground">
      <p>
        {company.legalName}
        {company.vat && ` · P.IVA ${company.vat}`}
      </p>
      <p>Pagina riservata: chiunque abbia questo link può vederla, non lo inoltri.</p>
    </footer>
  );
}

/** Transparency note of the quote pages: the open of the page is logged (data, IP, device) for 12 months. */
export function PublicTrackingNote({ privacyUrl }: { privacyUrl: string }) {
  return (
    <p className="mx-auto w-full max-w-2xl px-4 pt-3 text-xs leading-relaxed text-muted-foreground" data-testid="tracking-note">
      Per sapere che la proposta Le è arrivata registriamo quando apre questa pagina (data, indirizzo IP, tipo di dispositivo), per 12 mesi.
      {privacyUrl && (
        <>
          {" "}
          <a href={privacyUrl} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
            Informativa privacy
          </a>
        </>
      )}
    </p>
  );
}
