import { listCategories } from "@/server/categories";
import { listUsers } from "@/server/job-list";
import { catalogSchema, toCatalogDto } from "../dto/catalog";
import { defineOperation, type ApiOperation } from "../registry/types";

const get = defineOperation({
  id: "catalog.get",
  method: "GET",
  path: "/catalog",
  scopes: ["catalog:read"],
  rateClass: "read",
  input: {},
  output: catalogSchema,
  mutation: false,
  ifMatch: false,
  audit: { resourceType: "catalog", resourceId: () => null },
  summary: "Get the catalog",
  description:
    "Active project categories with their services, and the people a project can be assigned to (id and name only, no email; service accounts are not listed).",
  async handler(ctx) {
    return { body: toCatalogDto(listCategories(ctx.db), listUsers(ctx.db)) };
  },
});

export const ops: ApiOperation[] = [get];
