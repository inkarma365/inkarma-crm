import { listCategoriesHr } from "@/components/settings/categories-hr";
import { CategoriesEditor } from "@/components/settings/categories-editor";
import { getDb } from "@/db/client";
import { requireAdmin } from "@/lib/session";

export default async function CategoriePage() {
  await requireAdmin();
  return <CategoriesEditor categories={listCategoriesHr(getDb(), { includeArchived: true })} />;
}
