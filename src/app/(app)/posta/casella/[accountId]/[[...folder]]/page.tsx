import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MailScreen, type MailSearchParams } from "@/components/mail/client/mail-screen";
import mailDesk from "@/i18n/messages/mail-desk";
import { getT } from "@/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT(mailDesk))("meta.mail") };
}

type Props = { params: Promise<{ accountId: string; folder?: string[] }>; searchParams: Promise<MailSearchParams> };

export default async function MailboxPage({ params, searchParams }: Props) {
  const { accountId, folder } = await params;
  if (folder && folder.length > 1) notFound();
  return (
    <MailScreen
      scope={{ kind: "account", accountId, folderId: folder?.[0] ?? null }}
      searchParams={await searchParams}
    />
  );
}
