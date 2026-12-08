import { PublicFooter } from "@/components/public/shell";

type Company = { legalName: string; vat: string };

/** Footer of the ticket pages: the shared one (with «pagina riservata») for the portal, a plain one for the open form. */
export function TicketsFooter({ company, reserved = false }: { company: Company; reserved?: boolean }) {
  if (reserved) return <PublicFooter company={company} />;
  return (
    <footer className="mx-auto w-full max-w-2xl px-4 pt-2 pb-[max(2rem,env(safe-area-inset-bottom))] text-xs leading-relaxed text-muted-foreground">
      <p>
        {company.legalName}
        {company.vat && ` · P.IVA ${company.vat}`}
      </p>
    </footer>
  );
}
