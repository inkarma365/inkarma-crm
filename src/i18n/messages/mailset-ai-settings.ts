import { defineMessages } from "../define.ts";

export default defineMessages(
  "mailset-ai-settings",
  {
    title: "Modelli, budget e istruzioni",
    description: "Valgono per tutte le caselle; ogni casella può scegliere i suoi modelli.",
    draftModel: "Modello predefinito per le bozze",
    triageModel: "Modello predefinito per lo smistamento",
    budget: "Budget mensile in dollari",
    budgetHint: "Raggiunto il budget si fermano smistamento e bozze automatiche; a mano puoi continuare.",
    backfill: "Giorni da smistare alla prima sincronizzazione",
    backfillHint: "Da 0 a 30.",
    instructions: "Istruzioni di base",
    instructionsHint: "Le regole di scrittura messe all'inizio di ogni bozza. {current} di {max} caratteri.",
    reset: "Ripristina testo predefinito",
    saved: "Assistente salvato",
  },
  {
    title: "Modeli, proračun i upute",
    description: "Vrijedi za sve pretince; svaki pretinac može odabrati svoje modele.",
    draftModel: "Zadani model za skice",
    triageModel: "Zadani model za razvrstavanje",
    budget: "Mjesečni proračun u dolarima",
    budgetHint: "Kad se dosegne proračun, automatsko razvrstavanje i skice se zaustavljaju; ručno možeš nastaviti.",
    backfill: "Dani za razvrstavanje pri prvoj sinkronizaciji",
    backfillHint: "Od 0 do 30.",
    instructions: "Osnovne upute",
    instructionsHint: "Pravila pisanja na početku svake skice. {current} od {max} znakova.",
    reset: "Vrati zadani tekst",
    saved: "Postavke asistenta spremljene",
  },
);
