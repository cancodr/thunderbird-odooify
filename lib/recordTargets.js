// Added 2026-12-07. GPL-2.0; see LICENSE.
import { odooCall } from "./odooClient.js";
import { normalizeOdooAlias } from "./odooAddress.js";

const MODELS = {
  "crm.lead": ["name", "partner_id", "type", "active", "stage_id"],
  "sale.order": ["name", "partner_id", "state"],
  "purchase.order": ["name", "partner_id", "state"],
  "account.move": ["name", "partner_id", "state", "move_type", "ref"],
  "stock.picking": ["name", "partner_id", "state", "picking_type_code", "origin"],
};
// Reuse metadata only within the same configured operation and API client.
// Every destination read still fetches the actual record and its permissions.
const operationSchemas = new WeakMap();
function positiveId(value) {
  if (!/^[1-9]\d*$/.test(String(value))) throw new Error("The link must identify a saved record, not a list or new form.");
  const id = Number(value);
  if (!Number.isSafeInteger(id)) throw new Error("Invalid Odoo record number.");
  return id;
}
export function validateTarget(target) {
  if (!target || typeof target.model !== "string" || !/^[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*$/.test(target.model)) throw new Error("The link must identify a valid Odoo record type.");
  return {model: target.model, id: positiveId(target.id)};
}
export function parseRecordUrl(cfg, input) {
  let url;
  try { url = new URL(String(input).trim()); } catch { throw new Error("Paste the complete Odoo record URL from your browser."); }
  const origins = [new URL(cfg.url).origin];
  const aliases = normalizeOdooAlias(cfg.urlAlias);
  if (aliases) origins.push(...aliases.split(", "));
  if (!origins.includes(url.origin) || url.username || url.password) throw new Error("The record URL must belong to the configured Odoo address or one of its saved aliases.");
  if (url.searchParams.has("access_token")) throw new Error("Use the internal Odoo record URL, not a portal/share link.");
  if (url.searchParams.has("db") && url.searchParams.get("db") !== cfg.db) throw new Error("The URL specifies a different database.");
  if (/^\/web\/?$/.test(url.pathname)) {
    const values = new URLSearchParams(url.hash.slice(1));
    if (values.getAll("id").length !== 1 || values.getAll("model").length !== 1) throw new Error("The link must identify exactly one record and model.");
    return validateTarget({model:values.get("model"),id:values.get("id")});
  }
  const parts = url.pathname.split("/").filter(Boolean).map(part => decodeURIComponent(part));
  if (parts[0] !== "odoo" || parts.length < 3 || parts.some(part => /[\\/]/.test(part))) throw new Error("Unsupported Odoo URL. Copy the address while the record form is open.");
  const id = positiveId(parts.at(-1));
  const descriptor = parts.at(-2);
  if (descriptor.startsWith("m-")) return validateTarget({model:descriptor.slice(2),id});
  if (descriptor.includes(".")) return validateTarget({model:descriptor,id});
  if (/^action-[1-9]\d*$/.test(descriptor)) return {actionId:positiveId(descriptor.slice(7)),id};
  if (/^[a-z][a-z0-9_-]*$/.test(descriptor) && descriptor !== "new") return {actionPath:descriptor,id};
  throw new Error("The URL does not identify a supported Odoo record form.");
}
function rowList(value) {
  if (!Array.isArray(value)) throw new Error("Odoo returned invalid record details.");
  return value;
}
async function readGenericTarget(cfg, model, id, call) {
  let schemas = operationSchemas.get(cfg);
  if (!schemas) {schemas = new Map();operationSchemas.set(cfg,schemas);}
  let schema = schemas.get(model);
  if (!schema || schema.call !== call) {
    const models = rowList(await call(cfg,"ir.model/search_read",{domain:[["model","=",model]],fields:["model","name","is_mail_thread","transient"],limit:2}));
    const info = models[0];
    if (models.length !== 1 || info.model !== model || typeof info.name !== "string" || !info.name.trim()) throw new Error("Could not identify that Odoo record type.");
    if (info.is_mail_thread !== true || info.transient !== false) throw new Error("That record type does not support persistent Odoo chatter. Choose a saved business record with a conversation.");
    const fields = await call(cfg,`${model}/fields_get`,{allfields:["display_name","partner_id","state"],attributes:["type","relation","selection"]});
    if (!fields || typeof fields !== "object" || Array.isArray(fields) || fields.display_name?.type !== "char") throw new Error("Could not read that record type's display fields.");
    schema = {call,info,fields};schemas.set(model,schema);
  }
  const {info,fields} = schema;
  const hasPartner = fields.partner_id?.type === "many2one" && fields.partner_id.relation === "res.partner";
  const hasState = ["selection","char"].includes(fields.state?.type);
  // display_name can fall back to a formatted model/ID without fetching a
  // stored field. Search for the exact row so deleted IDs cannot look valid.
  const records = rowList(await call(cfg,`${model}/search_read`,{domain:[["id","=",id]],fields:["display_name",...(hasPartner?["partner_id"]:[]),...(hasState?["state"]:[])],limit:2,context:{active_test:false}}));
  if (!records.length) throw new Error("That record is no longer available in Odoo. Check the pasted URL.");
  const record = records[0];
  if (records.length !== 1 || record.id !== id || typeof record.display_name !== "string" || !record.display_name.trim()) throw new Error("Odoo returned inconsistent destination details.");
  const partner = hasPartner ? record.partner_id : false;
  if (partner !== false && !(Array.isArray(partner) && partner.length >= 2 && Number.isSafeInteger(partner[0]) && partner[0] > 0 && typeof partner[1] === "string")) throw new Error("Odoo returned invalid contact information.");
  if (hasState && record.state !== false && typeof record.state !== "string" && !(fields.state.type === "selection" && Number.isSafeInteger(record.state))) throw new Error("Odoo returned an invalid record status.");
  let state = hasState && record.state !== false ? String(record.state) : "";
  if (fields.state?.type === "selection" && Array.isArray(fields.state.selection)) {
    const option = fields.state.selection.find(option=>Array.isArray(option) && option[0] === record.state && typeof option[1] === "string");
    if (option) state = option[1];
  }
  return {model,id,kind:info.name,name:record.display_name,partnerId:partner?partner[0]:false,customer:partner?partner[1]:"—",partnerLabel:"Contact",state,reference:"",url:`${new URL(cfg.url).origin}/odoo/${model}/${id}`};
}
export async function readRecordTarget(cfg, target, call = odooCall) {
  const {model,id} = validateTarget(target);
  if (!Object.hasOwn(MODELS,model)) return readGenericTarget(cfg,model,id,call);
  // Stored fields are required: an id-only read is not an existence check.
  const records = rowList(await call(cfg, `${model}/read`, {ids:[id],fields:MODELS[model],context:{active_test:false}}));
  if (!records.length) throw new Error("That record is no longer available in Odoo. Check the pasted URL.");
  const record = records[0];
  if (records.length !== 1 || record.id !== id || !(typeof record.name === "string" || record.name === false)) throw new Error("Odoo returned inconsistent destination details.");
  if (model !== "crm.lead" && (typeof record.state !== "string" || !record.state)) throw new Error("Odoo did not return the record's status.");
  let kind;
  if (model === "crm.lead") {
    if (!["opportunity","lead"].includes(record.type) || typeof record.active !== "boolean") throw new Error("Odoo returned inconsistent CRM record details.");
    kind = record.type === "opportunity" ? "Opportunity" : "Lead";
  } else if (model === "sale.order") kind = ["draft","sent"].includes(record.state) ? "Quotation" : "Sales order";
  else if (model === "purchase.order") kind = ["draft","sent"].includes(record.state) ? "Request for quotation" : "Purchase order";
  else if (model === "account.move") {
    kind = {out_invoice:"Customer invoice",in_invoice:"Vendor bill",out_refund:"Customer credit note",in_refund:"Vendor credit note",out_receipt:"Sales receipt",in_receipt:"Purchase receipt",entry:"Journal entry"}[record.move_type];
    if (!kind) throw new Error("Odoo returned an unknown accounting record type.");
  } else {
    kind = {outgoing:"Delivery order",incoming:"Receipt",internal:"Internal transfer"}[record.picking_type_code];
    if (!kind) throw new Error("Odoo returned an unknown inventory operation type.");
  }
  const partner = record.partner_id;
  if (partner !== false && !(Array.isArray(partner) && partner.length >= 2 && Number.isSafeInteger(partner[0]) && partner[0] > 0 && typeof partner[1] === "string")) throw new Error("Odoo returned invalid customer information.");
  const states = model === "sale.order" ? {draft:"Quotation",sent:"Quotation sent",sale:"Sales order",cancel:"Cancelled"}
    : model === "purchase.order" ? {draft:"Request for quotation",sent:"RFQ sent","to approve":"To approve",purchase:"Purchase order",done:"Locked",cancel:"Cancelled"}
    : model === "account.move" ? {draft:"Draft",posted:"Posted",cancel:"Cancelled"}
    : {draft:"Draft",waiting:"Waiting for another operation",confirmed:"Waiting",assigned:"Ready",done:"Done",cancel:"Cancelled"};
  const state = model === "crm.lead" ? (Array.isArray(record.stage_id) ? record.stage_id[1] : "") : states[record.state] || record.state;
  const partnerLabel = model === "purchase.order" || (model === "account.move" && record.move_type.startsWith("in_")) ? "Vendor" : "Customer";
  return {model,id,kind,name:record.name && record.name !== "/" ? record.name : `${kind} #${id}`,partnerId:partner ? partner[0] : false,customer:partner ? partner[1] : `No ${partnerLabel.toLowerCase()} set`,partnerLabel,state,reference:record.ref || record.origin || "",
    url:`${new URL(cfg.url).origin}/odoo/${model}/${id}`};
}
export async function resolveRecordUrl(cfg, input, call = odooCall) {
  const parsed = parseRecordUrl(cfg, input);
  let target = parsed;
  if (!parsed.model) {
    const args = parsed.actionId ? {ids:[parsed.actionId],fields:["res_model","type"]} : {domain:[["path","=",parsed.actionPath]],fields:["res_model","type"],limit:2};
    const actions = rowList(await call(cfg, `ir.actions.act_window/${parsed.actionId ? "read" : "search_read"}`, args));
    if (!actions.length && parsed.actionPath && !Object.hasOwn(MODELS,parsed.actionPath)) {
      // Studio model names may contain underscores without dots. The generic
      // metadata check below validates the model and its chatter capability.
      return readGenericTarget(cfg,validateTarget({model:parsed.actionPath,id:parsed.id}).model,parsed.id,call);
    }
    if (actions.length !== 1 || actions[0].type !== "ir.actions.act_window") throw new Error("Could not identify the record type from that Odoo URL.");
    target = validateTarget({model:actions[0].res_model,id:parsed.id});
  }
  return readRecordTarget(cfg,target,call);
}
