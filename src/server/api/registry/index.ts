import { ops as actions } from "../ops/actions";
import { ops as catalog } from "../ops/catalog";
import { ops as customers } from "../ops/customers";
import { ops as domains } from "../ops/domains";
import { ops as events } from "../ops/events";
import { ops as files } from "../ops/files";
import { ops as jobs } from "../ops/jobs";
import { ops as mail } from "../ops/mail";
import { ops as meta } from "../ops/meta";
import { ops as search } from "../ops/search";
import { ops as services } from "../ops/services";
import { ops as tasks } from "../ops/tasks";
import type { ApiOperation } from "./types";

/** Every operation of the external API: HTTP, OpenAPI and MCP all read this list. */
export const registry: readonly ApiOperation[] = [
  ...meta,
  ...catalog,
  ...search,
  ...customers,
  ...services,
  ...jobs,
  ...actions,
  ...tasks,
  ...events,
  ...domains,
  ...files,
  ...mail,
];

export type { ApiOperation } from "./types";
