import type { Metadata } from "next";
import type { ReactNode } from "react";
import { PushToggle } from "@/components/pwa/push-toggle";
import { GoogleCalendarSettings } from "@/components/profile/google-calendar-settings";
import { IcsLinkSettings } from "@/components/profile/ics-link-settings";
import { LanguageForm } from "@/components/profile/language-form";
import { NotificationPrefs } from "@/components/profile/notification-prefs";
import { PasswordForm } from "@/components/profile/password-form";
import { ProfileNameForm } from "@/components/profile/profile-name-form";
import { PageHeader } from "@/components/shell/page-header";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/session";
import { getDeps } from "@/server/deps";
import { ensureIcalToken, icsFeedUrl } from "@/server/events";
import { googleCalendarConfig } from "@/server/google-calendar/config";
import { ALL_DAY_REMINDER_CHOICES, getGoogleCalendarStatus, TIMED_REMINDER_CHOICES } from "@/server/google-calendar/links";
import { getNotificationPrefs } from "@/server/profile";
import { vapidPublicKey } from "@/server/push";
import profileLanguage from "@/i18n/messages/profile-language";
import shellProfile from "@/i18n/messages/shell-profile";
import { getT } from "@/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(shellProfile);
  return { title: t("page.metaTitle") };
}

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

/** `?google=…&motivo=…` come back from the OAuth routes; anything but a single string is ignored. */
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

export default async function ProfiloPage({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const tLang = await getT(profileLanguage);
  const t = await getT(shellProfile);
  const prefs = getNotificationPrefs(getDb(), user.id);
  // the feed link is created on the first profile visit (Task 14)
  const icsUrl = icsFeedUrl(getDeps().baseUrl, ensureIcalToken(getDb(), user.id));
  return (
    <>
      <PageHeader title={t("page.title")} description={`${user.name} · ${user.email}`} />
      <div className="grid max-w-2xl gap-6">
        <Section id="profilo-nome" title={t("page.name")} description={t("page.nameDescription")}>
          <ProfileNameForm initialName={user.name} />
        </Section>
        <Section id="profilo-lingua" title={tLang("title")} description={tLang("description")}>
          <LanguageForm initialLocale={user.locale} />
        </Section>
        <Section id="profilo-notifiche" title={t("page.notifications")} description={t("page.notificationsDescription")}>
          <NotificationPrefs initial={prefs} />
        </Section>
        <Section id="profilo-dispositivo" title={t("page.device")} description={t("page.deviceDescription")}>
          <PushToggle publicKey={vapidPublicKey()} accountPushEnabled={prefs.notifyPush} />
        </Section>
        <Section
          id="profilo-google"
          title={t("page.google")}
          description={t("page.googleDescription")}
        >
          <GoogleCalendarSettings
            status={getGoogleCalendarStatus(getDb(), user.id)}
            configured={googleCalendarConfig() !== null}
            google={one(sp.google)}
            motivo={one(sp.motivo)}
            timedChoices={TIMED_REMINDER_CHOICES}
            allDayChoices={ALL_DAY_REMINDER_CHOICES}
          />
        </Section>
        <Section
          id="profilo-calendario"
          title={t("page.phoneCalendar")}
          description={t("page.phoneCalendarDescription")}
        >
          <IcsLinkSettings url={icsUrl} />
        </Section>
        <Section id="profilo-password" title={t("page.password")} description={t("page.passwordDescription")}>
          <PasswordForm />
        </Section>
      </div>
    </>
  );
}
