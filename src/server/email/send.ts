import type { Deps, MailAttachment } from "@/server/deps";
import type { Brand } from "./brand";
import { TEAM_FOOTER, oneLine } from "./content";
import { renderEmail, type EmailContent, type RenderOptions } from "./layout";

type MailerDeps = Pick<Deps, "mailer">;

export type ComposedEmail = { subject: string; html: string; text: string };

/** Subject + layout: the HTML and the plain-text alternative of one email. */
export function composeEmail(subject: string, content: EmailContent, brand: Brand, opts?: RenderOptions): ComposedEmail {
  return { subject: oneLine(subject), ...renderEmail(content, brand, opts) };
}

/** The inline attachment the `cid:` logo in the HTML points at; none without a logo. */
export function logoAttachments(brand: Brand): MailAttachment[] {
  const logo = brand.logo;
  if (!logo) return [];
  return [
    {
      filename: logo.mime === "image/png" ? "logo.png" : "logo.jpg",
      content: logo.bytes,
      cid: logo.cid,
      contentType: logo.mime,
      contentDisposition: "inline",
    },
  ];
}

export type CustomerEmailInput = {
  to: string;
  bcc?: string;
  subject: string;
  content: EmailContent;
  brand: Brand;
  attachments?: MailAttachment[];
};

/** Every email to a customer goes through here: branded HTML + plain text. Throws what the mailer throws. */
export async function sendCustomerEmail(deps: MailerDeps, input: CustomerEmailInput): Promise<void> {
  const { subject, html, text } = composeEmail(input.subject, input.content, input.brand);
  const attachments = [...logoAttachments(input.brand), ...(input.attachments ?? [])];
  await deps.mailer.send({
    to: input.to,
    ...(input.bcc ? { bcc: input.bcc } : {}),
    subject,
    text,
    html,
    ...(attachments.length ? { attachments } : {}),
  });
}

export type TeamEmailInput = {
  to: string;
  subject: string;
  content: EmailContent;
  brand: Brand;
};

/** Emails to the team (notifications, test sends): same layout, footer «Notifica automatica…» unless given. */
export async function sendTeamEmail(deps: MailerDeps, input: TeamEmailInput): Promise<void> {
  const content = { ...input.content, footerNote: input.content.footerNote ?? TEAM_FOOTER };
  const { subject, html, text } = composeEmail(input.subject, content, input.brand);
  const attachments = logoAttachments(input.brand);
  await deps.mailer.send({ to: input.to, subject, text, html, ...(attachments.length ? { attachments } : {}) });
}
