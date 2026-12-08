import { Literata } from "next/font/google";
import { MailProvider } from "@/components/mail/client/mail-provider";
import { ComposeDockHost } from "@/components/mail/compose/compose-dock";

// the face of the letters (plain-text emails, drafts, composer): loaded only under /posta
const literata = Literata({ subsets: ["latin"], variable: "--font-letter-face", display: "swap" });

export default function MailLayout({ children }: { children: React.ReactNode }) {
  return (
    <MailProvider fontClass={literata.variable}>
      {children}
      <ComposeDockHost />
    </MailProvider>
  );
}
