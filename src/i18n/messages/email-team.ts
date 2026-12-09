import { defineMessages } from "../define.ts";

/** Chrome of the team notification email (the recipient is a colleague: it follows their language). */
export default defineMessages(
  "email-team",
  {
    footer: "Notifica automatica del CRM inKarma",
    footerWithProfile:
      "Notifica automatica del CRM inKarma. Puoi disattivare le email dal tuo profilo: {url}",
    openCrm: "Apri nel CRM",
  },
  {
    footer: "Automatska obavijest inKarma CRM-a",
    footerWithProfile:
      "Automatska obavijest inKarma CRM-a. E-poštu možeš isključiti u svom profilu: {url}",
    openCrm: "Otvori u CRM-u",
  },
);
