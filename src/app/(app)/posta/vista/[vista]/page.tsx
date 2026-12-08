import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { MailScreen, type MailSearchParams } from "@/components/mail/client/mail-screen";
import { viewLabel } from "@/components/mail/client/url-state";
import { isMailView, mailViewHref } from "@/domain/mail/types";
import mailDesk from "@/i18n/messages/mail-desk";
import { getLocale, getT } from "@/i18n/server";

type Props = { params: Promise<{ vista: string }>; searchParams: Promise<MailSearchParams> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { vista } = await params;
  const t = await getT(mailDesk);
  return { title: isMailView(vista) ? t("meta.view", { view: viewLabel(vista, await getLocale()) }) : t("meta.mail") };
}

export default async function MailViewPage({ params, searchParams }: Props) {
  const { vista } = await params;
  if (!isMailView(vista)) notFound();
  // the inbox and the approval desk have their own address
  if (vista === "arrivo" || vista === "approvare" || vista === "bozze") redirect(mailViewHref(vista));
  return <MailScreen scope={{ kind: "view", view: vista }} searchParams={await searchParams} />;
}
