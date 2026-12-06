import type { Metadata } from "next";
import type { ReactNode } from "react";
import { PushToggle } from "@/components/pwa/push-toggle";
import { IcsLinkSettings } from "@/components/profile/ics-link-settings";
import { NotificationPrefs } from "@/components/profile/notification-prefs";
import { PasswordForm } from "@/components/profile/password-form";
import { ProfileNameForm } from "@/components/profile/profile-name-form";
import { PageHeader } from "@/components/shell/page-header";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/session";
import { getDeps } from "@/server/deps";
import { ensureIcalToken, icsFeedUrl } from "@/server/events";
import { getNotificationPrefs } from "@/server/profile";
import { vapidPublicKey } from "@/server/push";

export const metadata: Metadata = { title: "Profilo · inKarma CRM" };

/** One block of the profile page. */
function Section({ id, title, description, children }: { id: string; title: string; description?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="rounded-xl border bg-card p-4 text-card-foreground md:p-6">
      <h2 id={id} className="text-base font-semibold">
        {title}
      </h2>
      {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

export default async function ProfiloPage() {
  const user = await requireUser();
  const prefs = getNotificationPrefs(getDb(), user.id);
  // the feed link is created on the first profile visit (Task 14)
  const icsUrl = icsFeedUrl(getDeps().baseUrl, ensureIcalToken(getDb(), user.id));
  return (
    <>
      <PageHeader title="Profilo" description={`${user.name} · ${user.email}`} />
      <div className="grid max-w-2xl gap-6">
        <Section id="profilo-nome" title="Il tuo nome" description="Compare nei progetti, nella timeline e nelle notifiche.">
          <ProfileNameForm initialName={user.name} />
        </Section>
        <Section id="profilo-notifiche" title="Notifiche" description="Come vuoi essere avvisato quando un progetto ti riguarda.">
          <NotificationPrefs initial={prefs} />
        </Section>
        <Section
          id="profilo-dispositivo"
          title="Questo dispositivo"
          description="Le notifiche push si attivano su ogni telefono o computer che usi."
        >
          <PushToggle publicKey={vapidPublicKey()} accountPushEnabled={prefs.notifyPush} />
        </Section>
        <Section
          id="profilo-calendario"
          title="Calendario sul telefono"
          description="I tuoi appuntamenti (ultimi 30 giorni e prossimi 6 mesi) in Google Calendar o nel Calendario di Apple. Chi ha il link li vede: non condividerlo."
        >
          <IcsLinkSettings url={icsUrl} />
        </Section>
        <Section id="profilo-password" title="Password" description="Cambiala qui; le altre sessioni aperte verranno chiuse se lo scegli.">
          <PasswordForm />
        </Section>
      </div>
    </>
  );
}
