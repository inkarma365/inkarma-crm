import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { MailScreen, type MailSearchParams } from "@/components/mail/client/mail-screen";
import { viewLabel } from "@/components/mail/client/url-state";
import { isMailView, mailViewHref } from "@/domain/mail/types";

type Props = { params: Promise<{ vista: string }>; searchParams: Promise<MailSearchParams> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { vista } = await params;
  return { title: isMailView(vista) ? `${viewLabel(vista)} · Posta · inKarma CRM` : "Posta · inKarma CRM" };
}

export default async function MailViewPage({ params, searchParams }: Props) {
  const { vista } = await params;
  if (!isMailView(vista)) notFound();
  // the inbox and the approval desk have their own address
  if (vista === "arrivo" || vista === "approvare" || vista === "bozze") redirect(mailViewHref(vista));
  return <MailScreen scope={{ kind: "view", view: vista }} searchParams={await searchParams} />;
}
