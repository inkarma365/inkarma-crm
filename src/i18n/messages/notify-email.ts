import { defineMessages } from "../define.ts";

/**
 * Impostazioni › Messaggi: names and descriptions of the email kinds (operator-facing), the test
 * prefix, and the sample of the team email. The emails themselves for customers stay Italian.
 */
export default defineMessages(
  "notify-email",
  {
    kind: {
      statusDescription: "Inviata al cliente quando il progetto passa a questo stato.",
      quote: {
        label: "Proposta",
        description: "Inviata con «Invia preventivo»: importo, dettaglio e pulsante per approvare.",
      },
      receipt: {
        label: "Scheda progetto",
        description: "La scheda del progetto in PDF (allegata) con il link per seguirlo.",
      },
      sign: {
        label: "Link per la firma",
        description: "Invita il cliente a firmare la scheda progetto online (scheda allegata).",
      },
      share: {
        label: "File condivisi",
        description: "Inviata a chi riceve un link con dei file dalla sezione File.",
      },
      team: {
        label: "Notifica al team",
        description:
          "Email di avviso ai colleghi (nuovo progetto assegnato, scadenze…), se l'hanno attivata nel profilo.",
      },
      renewal: {
        label: "Promemoria di rinnovo",
        description: "Servizi e domini in scadenza, con totale e IVA.",
      },
      overdue: {
        label: "Sollecito di pagamento",
        description: "Servizi scaduti e non ancora rinnovati.",
      },
    },
    testPrefix: "[Prova] ",
    sampleTeamTitle: "Nuovo progetto {code}",
  },
  {
    kind: {
      statusDescription: "Šalje se klijentu kad projekt prijeđe u ovaj status.",
      quote: {
        label: "Prijedlog",
        description: "Šalje se s „Pošalji ponudu“: iznos, pojedinosti i gumb za odobrenje.",
      },
      receipt: {
        label: "Projektni list",
        description: "Projektni list u PDF-u (u privitku) s poveznicom za praćenje projekta.",
      },
      sign: {
        label: "Poveznica za potpis",
        description: "Poziva klijenta da online potpiše projektni list (list je u privitku).",
      },
      share: {
        label: "Dijeljene datoteke",
        description: "Šalje se onome tko primi poveznicu s datotekama iz odjeljka Datoteke.",
      },
      team: {
        label: "Obavijest timu",
        description:
          "E-mail s obavijesti kolegama (dodijeljen novi projekt, rokovi…), ako su ga uključili u profilu.",
      },
      renewal: {
        label: "Podsjetnik za obnovu",
        description: "Usluge i domene koje uskoro ističu, s ukupnim iznosom i PDV-om.",
      },
      overdue: {
        label: "Opomena za plaćanje",
        description: "Istekle usluge koje još nisu obnovljene.",
      },
    },
    testPrefix: "[Test] ",
    sampleTeamTitle: "Novi projekt {code}",
  },
);
