import { MessagesEditor } from "@/components/settings/messages-editor";
import { getDb } from "@/db/client";
import { DEFAULT_SETTINGS } from "@/domain/defaults";
import { requireAdmin } from "@/lib/session";
import { publicBaseUrl } from "@/server/deps";
import { EMAIL_KINDS } from "@/server/email/catalog";
import { getSettings } from "@/server/settings";

export default async function MessaggiPage() {
  await requireAdmin();
  const s = getSettings(getDb());
  return (
    <MessagesEditor
      initial={{ templates: s.templates, quoteTemplate: s.quoteTemplate }}
      defaults={{ templates: DEFAULT_SETTINGS.templates, quoteTemplate: DEFAULT_SETTINGS.quoteTemplate }}
      example={{ azienda: s.company.name, baseUrl: publicBaseUrl() }}
      otherKinds={EMAIL_KINDS.filter((k) => !k.editable).map(({ key, label, description, audience }) => ({ key, label, description, audience }))}
    />
  );
}
