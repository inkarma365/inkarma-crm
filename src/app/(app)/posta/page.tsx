import type { Metadata } from "next";
import { MailScreen, type MailSearchParams } from "@/components/mail/client/mail-screen";
import mailDesk from "@/i18n/messages/mail-desk";
import { getT } from "@/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT(mailDesk))("meta.mail") };
}

export default async function MailPage({ searchParams }: { searchParams: Promise<MailSearchParams> }) {
  return <MailScreen scope={{ kind: "view", view: "arrivo" }} searchParams={await searchParams} />;
}
