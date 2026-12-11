// Local links for confirmed imports. GPL-2.0; added 2026-12-10.
// Original Message-IDs survive Thunderbird moves and changes to its numeric IDs.
import { accountScope } from "./crmConfig.js";
import { unifyMessageId } from "./odooClient.js";

const KEY = "odooifyMessageLinks";
const JOURNAL = "elkorImportJournal";
const MODEL = /^[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*$/;
const object = value => value && typeof value === "object" && !Array.isArray(value);
const text = value => typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 500) : "";
const recordKey = target => JSON.stringify([target.model, target.id]);

function messageId(value) {
  if (typeof value !== "string") return null;
  const normalized = unifyMessageId(value);
  return normalized && !/[\s<>]/.test(normalized) ? normalized : null;
}

function context(cfg, uid, originalId) {
  const origin = new URL(cfg.url);
  if (!["https:", "http:"].includes(origin.protocol)) throw new Error("A valid Odoo server is required for saved message links.");
  const id = messageId(originalId);
  return {origin:origin.origin, scope:accountScope(cfg, uid), id};
}

function targetLink(target, origin) {
  if (!object(target) || typeof target.model !== "string" || !MODEL.test(target.model) || !Number.isSafeInteger(target.id) || target.id <= 0) return null;
  const {model, id} = target;
  return {model, id, kind:text(target.kind) || (model === "crm.lead" ? "Opportunity" : model), name:text(target.name) || `#${id}`,
    url:`${origin}/odoo/${encodeURIComponent(model)}/${id}`};
}

function parseKey(key) {
  try { const value = JSON.parse(key); return Array.isArray(value) ? value : null; }
  catch { return null; }
}

function collect(data, ctx) {
  if (!ctx.id) return [];
  const links = new Map();
  const journal = object(data[JOURNAL]) ? data[JOURNAL] : {};
  for (const [key, entry] of Object.entries(journal)) {
    const parts = parseKey(key);
    if (!parts || ![2, 4].includes(parts.length) || parts[0] !== ctx.scope || messageId(parts[1]) !== ctx.id || !object(entry) || entry.complete !== true) continue;
    let model;
    if (entry.kind === "existing") model = entry.targetModel;
    else if (!Object.hasOwn(entry, "kind") && !Object.hasOwn(entry, "targetModel") && parts.length === 2) model = "crm.lead";
    else continue;
    if (parts.length === 4 && (model !== parts[2] || entry.leadId !== parts[3])) continue;
    const link = targetLink({model, id:entry.leadId}, ctx.origin);
    if (link) links.set(recordKey(link), link);
  }
  const index = object(data[KEY]) ? data[KEY] : {};
  // Read bracketed legacy keys too; all newly saved keys use the normalized ID.
  for (const [key, entries] of Object.entries(index)) {
    const parts = parseKey(key);
    if (!parts || parts.length !== 2 || parts[0] !== ctx.scope || messageId(parts[1]) !== ctx.id || !Array.isArray(entries)) continue;
    for (const target of entries) {
      const link = targetLink(target, ctx.origin);
      if (link) links.set(recordKey(link), link);
    }
  }
  return [...links.values()];
}

export function createMessageLinkStore(storage) {
  let queue = Promise.resolve();
  return {
    async list(cfg, uid, originalId) {
      await queue;
      const ctx = context(cfg, uid, originalId);
      if (!ctx.id) return [];
      return collect(await storage.get([KEY, JOURNAL]), ctx);
    },
    remember(cfg, uid, originalId, target) {
      const next = queue.then(async () => {
        const ctx = context(cfg, uid, originalId), link = targetLink(target, ctx.origin);
        if (!ctx.id) throw new Error("A usable original Message-ID is required to save an Odoo link.");
        if (!link) throw new Error("A valid confirmed Odoo record is required to save a message link.");
        const data = await storage.get([KEY, JOURNAL]);
        const links = new Map(collect(data, ctx).map(item => [recordKey(item), item]));
        links.set(recordKey(link), link);
        const saved = [...links.values()].map(({model, id, kind, name}) => ({model, id, kind, name}));
        const index = object(data[KEY]) ? data[KEY] : {};
        await storage.set({[KEY]:{...index, [JSON.stringify([ctx.scope, ctx.id])]:saved}});
        return [...links.values()];
      });
      queue = next.catch(() => {});
      return next;
    },
  };
}
