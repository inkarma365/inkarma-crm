import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/session";

export default async function PostaImpostazioniPage() {
  await requireAdmin();
  redirect("/posta/impostazioni/caselle");
}
