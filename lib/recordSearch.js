// Added 2026-12-11. Read-only destination search. GPL-2.0; see LICENSE.
import { odooCall } from "./odooClient.js";

const COMMON_TYPES = [
  ["crm.lead", "CRM leads and opportunities"],
  ["sale.order", "Quotations and sales orders"],
  ["purchase.order", "RFQs and purchase orders"],
  ["account.move", "Invoices, bills and journal entries"],
  ["stock.picking", "Deliveries, receipts and transfers"],
  ["res.partner", "Contacts"],
  ["project.project", "Projects"],
  ["project.task", "Tasks"],
];
const COMMON_LABELS = new Map(COMMON_TYPES);
const MODEL = /^[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*$/;
const DISCOVERY_LIMIT = 1000;

export function recordSearchQuery(value) {
  if (typeof value !== "string") throw new Error("Enter a record name or reference to search for.");
  const query = value.trim();
  if (query.length < 2 || query.length > 120 || /[\x00-\x1f\x7f]/.test(query)) throw new Error("Use between 2 and 120 characters for the record search.");
  return query;
}

export async function getRecordSearchTypes(cfg, call = odooCall) {
  let rows;
  try {
    rows = await call(cfg, "ir.model/search_read", {
      domain: [["is_mail_thread", "=", true], ["transient", "=", false]],
      fields: ["model", "name", "is_mail_thread", "transient"],
      order: "name, model", limit: DISCOVERY_LIMIT + 1,
    });
  } catch (error) {
    // Known destinations can still be searched when model metadata is denied.
    // Connectivity/authentication failures must not masquerade as an empty list.
    if (error.status !== 403) throw error;
    return {
      types: COMMON_TYPES.map(([model, label]) => ({model, label, global: true})),
      failures: [{label: "Additional record types", message: "Odoo did not allow record-type discovery. Search common types or paste a record URL."}],
    };
  }
  if (!Array.isArray(rows) || rows.length > DISCOVERY_LIMIT) throw new Error("Odoo returned an incomplete or invalid record-type list. Use a record URL instead.");
  const seen = new Set();
  const types = rows.map(row => {
    if (!row || typeof row.model !== "string" || !MODEL.test(row.model) || typeof row.name !== "string" || !row.name.trim() || row.is_mail_thread !== true || row.transient !== false || seen.has(row.model)) throw new Error("Odoo returned invalid searchable record types.");
    seen.add(row.model);
    return {model: row.model, label: COMMON_LABELS.get(row.model) || row.name.trim(), global: COMMON_LABELS.has(row.model)};
  });
  types.sort((a, b) => a.label.localeCompare(b.label) || a.model.localeCompare(b.model));
  return {types, failures: []};
}

export async function searchRecordTargets(cfg, options, call = odooCall) {
  const query = recordSearchQuery(options?.query);
  const model = options?.model ?? "";
  if (typeof model !== "string" || (model && !MODEL.test(model))) throw new Error("Choose a valid record type to search.");
  const catalog = options?.catalog || await getRecordSearchTypes(cfg, call);
  const types = model ? catalog.types.filter(type => type.model === model) : catalog.types.filter(type => type.global);
  if (model && types.length !== 1) throw new Error("That record type is not available for search. Refresh the review and choose a listed type.");
  if (!types.length) throw new Error("No common record types are available. Choose a record type or paste a record URL.");
  const limit = model ? 30 : 6;
  // ilike adds the outer wildcards. Escape user wildcards so '%' and '_'
  // search for those characters rather than broadening the search domain.
  const literal = query.replace(/[\\%_]/g, "\\$&");
  const results = [], failures = [...(catalog.failures || [])];
  let truncated = false;
  for (const type of types) {
    try {
      const rows = await call(cfg, `${type.model}/search_read`, {
        domain: [["display_name", "ilike", literal]], fields: ["display_name"],
        order: "id desc", limit: limit + 1,
      });
      if (!Array.isArray(rows) || rows.length > limit + 1) throw new Error("Odoo returned invalid search results.");
      const seen = new Set();
      for (const row of rows) {
        if (!row || !Number.isSafeInteger(row.id) || row.id < 1 || typeof row.display_name !== "string" || !row.display_name.trim() || seen.has(row.id)) throw new Error("Odoo returned invalid search results.");
        seen.add(row.id);
      }
      truncated ||= rows.length > limit;
      for (const row of rows.slice(0, limit)) results.push({model: type.model, id: row.id, name: row.display_name, kind: type.label, url: `${new URL(cfg.url).origin}/odoo/${type.model}/${row.id}`});
    } catch (error) {
      // Stop requests on a shared cooldown, expired credentials or a timeout.
      if ([401, 429].includes(error.status) || error.name === "AbortError") throw error;
      failures.push({label: type.label, message: error.status === 403 ? "You do not have read access to this record type." : error.message || "Could not search this record type."});
    }
  }
  return {results, truncated, failures};
}
