import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MailScreen, type MailSearchParams } from "@/components/mail/client/mail-screen";

export const metadata: Metadata = { title: "Posta · inKarma CRM" };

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
