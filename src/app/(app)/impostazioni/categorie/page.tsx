import { CategoriesEditor } from "@/components/settings/categories-editor";
import { getDb } from "@/db/client";
import { requireAdmin } from "@/lib/session";
import { listCategories } from "@/server/categories";

export default async function CategoriePage() {
  await requireAdmin();
  return <CategoriesEditor categories={listCategories(getDb(), { includeArchived: true })} />;
}
