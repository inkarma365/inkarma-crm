import type { Metadata } from "next";
import { MailScreen, type MailSearchParams } from "@/components/mail/client/mail-screen";

export const metadata: Metadata = { title: "Posta · inKarma CRM" };

export default async function MailPage({ searchParams }: { searchParams: Promise<MailSearchParams> }) {
  return <MailScreen scope={{ kind: "view", view: "arrivo" }} searchParams={await searchParams} />;
}
