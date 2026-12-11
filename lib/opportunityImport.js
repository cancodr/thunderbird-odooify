// Elkor Odoo Mail Link, added 2026-12-04. GPL-2.0; see LICENSE.
// Modified 2026-12-07: verify returned IDs directly and overlap independent checks.
import { odooCall, findMail, findMailOnRecord } from "./odooClient.js";
import { accountScope } from "./crmConfig.js";
import { escapeHtml, rewriteInlineImages } from "./thunderbirdMail.js";
import { readRecordTarget, validateTarget } from "./recordTargets.js";

const JOURNAL = "elkorImportJournal";
const QUIET_CREATE = { tracking_disable: true, mail_create_nosubscribe: true, mail_auto_subscribe_no_notify: true };

export async function digestHex(algorithm, bytes) {
  const result = new Uint8Array(await crypto.subtle.digest(algorithm, bytes));
  return Array.from(result, b => b.toString(16).padStart(2, "0")).join("");
}
export async function importReference(messageId) {
  return "Elkor mail import " + await digestHex("SHA-256", new TextEncoder().encode(messageId));
}
function rows(value) {
  if (!Array.isArray(value)) throw new Error("Odoo returned an invalid record list.");
  return value;
}
function recordIds(value, expected) {
  const ids = Array.isArray(value) ? value : [value];
  if (ids.length !== expected || ids.some(id => !Number.isSafeInteger(id) || id <= 0)) throw new Error("Odoo returned unexpected record identifiers. Check the import status before retrying.");
  return ids;
}
function idOf(value) { return Array.isArray(value) ? value[0] : value; }
async function together(promises) {
  const results = await Promise.allSettled(promises);
  for (const result of results) if (result.status === "rejected") throw result.reason;
  return results.map(result => result.value);
}
export function recordUrl(cfg, model, id) {
  return `${new URL(cfg.url).origin}/odoo/${encodeURIComponent(model)}/${id}`;
}

// All writes have a durable pre-write journal entry. A failed read never proves absence.
// After an uncertain write, an absent reconciliation result blocks a blind retry.
export function createOpportunityImporter({ storage, call = odooCall, lookup = findMail, lookupTarget = findMailOnRecord }) {
  async function load(key) { return (await storage.get(JOURNAL))[JOURNAL]?.[key] || null; }
  async function save(key, entry) {
    const journal = (await storage.get(JOURNAL))[JOURNAL] || {};
    journal[key] = entry;
    await storage.set({ [JOURNAL]: journal });
  }
  async function write(cfg, route, params, plan, key, flag) {
    plan[flag] = true;
    await save(key, plan);
    try { return await call(cfg, route, params); }
    catch (err) {
      // Explicit rejection before execution is safe to retry after correction.
      // A proxy/server/transport failure remains uncertain, including HTTP 5xx.
      if (err.requestNotSent === true || (err.code === "odoo_error" && [400, 401, 403, 404, 422].includes(err.status))) {
        plan[flag] = false;
        await save(key, plan);
      }
      throw err;
    }
  }
  async function readLead(cfg, id, destination) {
    const lead = rows(await call(cfg, "crm.lead/read", { ids: [id], fields: ["name", "type", "user_id", "team_id", "stage_id", "active"], context: { active_test: false } }))[0];
    if (!lead || lead.id !== id || !lead.active || lead.type !== "opportunity" || idOf(lead.user_id) !== destination.uid || idOf(lead.team_id) !== destination.team.id || idOf(lead.stage_id) !== destination.stage.id) {
      throw new Error("Odoo changed the new opportunity's owner, team, or stage. Review the opportunity and import status before continuing.");
    }
    return lead;
  }
  async function findCreatedLead(cfg, reference) {
    const found = rows(await call(cfg, "crm.lead/search_read", { domain: [["description", "ilike", reference]],
      fields: ["id", "description"], limit: 3, context: { active_test: false } }));
    const exact = found.filter(r => typeof r.description === "string" && r.description.includes(reference));
    if (exact.length > 1) throw new Error("More than one opportunity has this import reference. Review them in Odoo before continuing.");
    return exact[0]?.id || null;
  }
  async function ensureAttachments(cfg, email, plan, reference, key, newlyCreated = false) {
    const model = plan.targetModel || "crm.lead";
    if (!email.attachments.length) {
      // Body-only imports do not need attachment reads, uploads or token calls.
      // An unfinished old build may already have uploaded an automatic .eml;
      // leave that partial import intact for review rather than discarding it.
      if (plan.attemptedAttachments || plan.attachmentIds?.length) {
        throw new Error("This unfinished import already has attachments from an earlier attempt. Review its opportunity before continuing with the new attachment settings.");
      }
      return [];
    }
    // A record just created by this operation has no prior importer attachment set.
    // Resumed records still require a complete search before any upload retry.
    const existing = newlyCreated && !plan.attemptedAttachments ? [] : rows(await call(cfg, "ir.attachment/search_read", { domain: [["res_model", "=", model], ["res_id", "=", plan.leadId], ["description", "ilike", reference]],
      fields: ["id", "name", "description", "file_size", "checksum"], limit: email.attachments.length + 2 }));
    if (!existing.length) {
      if (plan.attemptedAttachments) throw new Error("The attachment upload outcome is still uncertain. Recheck status later; this build will not upload another copy blindly.");
      const ids = await write(cfg, "ir.attachment/create", {
        vals_list: email.attachments.map((file, i) => ({ name: file.name, raw: file.base64, mimetype: file.type,
          type: "binary", res_model: model, res_id: plan.leadId, description: `${reference}; attachment ${i}` })),
        context: { image_no_postprocess: true },
      }, plan, key, "attemptedAttachments");
      plan.attachmentIds = recordIds(ids, email.attachments.length);
      await save(key, plan);
      return ensureAttachments(cfg, email, plan, reference, key);
    }
    if (existing.length !== email.attachments.length) throw new Error("Only part of the attachment set was found. Review this import in Odoo before continuing.");
    const files = [];
    for (let i = 0; i < email.attachments.length; i++) {
      const file = email.attachments[i];
      const matches = existing.filter(r => r.description === `${reference}; attachment ${i}`);
      const row = matches[0];
      const bytes = Uint8Array.from(atob(file.base64), c => c.charCodeAt(0));
      const checksum = await digestHex("SHA-1", bytes);
      const checksumMatches = row?.checksum === checksum || (file.size === 0 && row?.checksum === false);
      if (matches.length !== 1 || row.name !== file.name || row.file_size !== file.size || !checksumMatches) {
        throw new Error("An uploaded attachment differs from the original. The email has not been posted.");
      }
      files.push({ ...file, id: row.id });
    }
    const inline = files.filter(f => f.contentId);
    if (inline.length) {
      const tokens = await call(cfg, "ir.attachment/generate_access_token", { ids: inline.map(f => f.id) });
      if (!Array.isArray(tokens) || tokens.length !== inline.length || tokens.some(t => typeof t !== "string" || !t)) throw new Error("Could not prepare the inline images for Odoo replies.");
      inline.forEach((file, i) => file.accessToken = tokens[i]);
    }
    return files;
  }
  async function assertPosted(cfg, found, leadId, attachmentIds, email, model = "crm.lead") {
    if (found.status !== "found" || found.model !== model || found.resId !== leadId) throw new Error("The email was found on a different record. Review the record before continuing.");
    const message = rows(await call(cfg, "mail.message/read", { ids: [found.odooMessageId], fields: ["model", "res_id", "message_id", "message_type", "attachment_ids"] }))[0];
    if (!message) throw Object.assign(new Error("The previously imported email is no longer available in Odoo."), {code: "imported_message_missing"});
    if (!message || message.id !== found.odooMessageId || message.model !== model || message.res_id !== leadId || message.message_id !== `<${email.messageId}>` || message.message_type !== "email" || !Array.isArray(message.attachment_ids) || attachmentIds.some(id => !message.attachment_ids.includes(id))) {
      throw new Error("The posted email or its attachments could not be verified. Recheck status before retrying.");
    }
  }

  const implementation = {
    async run(cfg, destination, email, { title = email.subject, onProgress = () => {}, reimportDeleted = false } = {}) {
      if (!title.trim()) throw new Error("Enter an opportunity title.");
      const key = JSON.stringify([accountScope(cfg, destination.uid), email.messageId]);
      let plan = await load(key);
      const journal = (await storage.get(JOURNAL))[JOURNAL] || {};
      for (const [entryKey,entry] of Object.entries(journal)) {
        let parts;
        try { parts = JSON.parse(entryKey); } catch { continue; }
        if (Array.isArray(parts) && parts.length === 4 && parts[0] === accountScope(cfg,destination.uid) && parts[1] === email.messageId && !entry.complete) {
          throw new Error("This email has an unfinished import to an existing record. Select that destination to reconcile it.");
        }
      }
      if (plan?.kind === "existing") {
        if (!plan.complete || !plan.odooMessageId) throw new Error("This email has an unfinished import to an existing record. Select that destination to reconcile it.");
        const found = {status:"found",model:plan.targetModel,resId:plan.leadId,odooMessageId:plan.odooMessageId};
        await assertPosted(cfg,found,plan.leadId,plan.attachmentIds,email,plan.targetModel);
        return {...found,status:"existing",url:recordUrl(cfg,plan.targetModel,plan.leadId)};
      }
      let duplicate;
      if (reimportDeleted && !plan) throw new Error("The previous import changed. Open the review again.");
      if (plan?.odooMessageId && plan.leadId && Array.isArray(plan.attachmentIds)) {
        const known = {status: "found", model: "crm.lead", resId: plan.leadId, odooMessageId: plan.odooMessageId};
        let missing = false;
        try { await assertPosted(cfg, known, plan.leadId, plan.attachmentIds, email); }
        catch (err) {
          if (err.code !== "imported_message_missing" || !plan.complete) throw err;
          // Odoo's virtual id field can be returned for a browsed ID even if
          // its database row was deleted. A stored field forces a real fetch;
          // it also preserves AccessError instead of treating denied access as deletion.
          const previous = rows(await call(cfg, "crm.lead/read", {ids:[plan.leadId],fields:["id","name"],context:{active_test:false}}));
          if (previous.length && (previous.length !== 1 || previous[0].id !== plan.leadId || typeof previous[0].name !== "string")) {
            throw new Error("Odoo returned an invalid opportunity existence response. Recheck status before importing again.");
          }
          if (previous.length) throw new Error("The imported email is unavailable, but its opportunity still exists. Open that opportunity before importing again.");
          if (!reimportDeleted) throw Object.assign(new Error("The previous opportunity and its imported email are no longer available. You can re-import this email as a new opportunity."), {canReimportDeleted:true});
          // Explicit confirmation only. Errors or an accessible existing record
          // never clear the old journal or authorize another write.
          duplicate = await lookup(cfg, email.messageId);
          if (duplicate.status === "found") return {...duplicate,status:"existing",url:duplicate.model && duplicate.resId ? recordUrl(cfg,duplicate.model,duplicate.resId) : null};
          if (duplicate.status !== "not_found") throw new Error("Could not determine whether this email exists in Odoo.");
          plan = null;
          missing = true;
        }
        if (!missing) {
          if (!plan.complete) await readLead(cfg, plan.leadId, destination);
          plan.complete = true;
          await save(key, plan);
          return {status: "complete", resId: plan.leadId, url: recordUrl(cfg, "crm.lead", plan.leadId)};
        }
      }
      onProgress("Checking whether this email already exists in Odoo…");
      duplicate ??= await lookup(cfg, email.messageId);
      if (duplicate.status === "found") {
        if (!plan) return { ...duplicate, status: "existing", url: duplicate.model && duplicate.resId ? recordUrl(cfg, duplicate.model, duplicate.resId) : null };
        if (!plan.leadId) plan.leadId = await findCreatedLead(cfg, plan.reference);
        if (!plan.leadId || duplicate.model !== "crm.lead" || duplicate.resId !== plan.leadId) throw new Error("This email already exists on another Odoo record. Open it before making further changes.");
        if (!plan.attachmentIds) throw new Error("The import journal is incomplete. Review the existing email in Odoo.");
        await together([assertPosted(cfg, duplicate, plan.leadId, plan.attachmentIds, email),
          ...(!plan.complete ? [readLead(cfg, plan.leadId, destination)] : [])]);
        plan.complete = true;
        await save(key, plan);
        return { status: "complete", resId: plan.leadId, url: recordUrl(cfg, "crm.lead", plan.leadId) };
      }
      if (duplicate.status !== "not_found") throw new Error("The email's existing import status could not be determined.");
      const reference = await importReference(email.messageId);
      if (!plan) {
        plan = { reference, title: title.trim(), destination: { uid: destination.uid, teamId: destination.team.id, stageId: destination.stage.id }, startedAt: new Date().toISOString() };
        await save(key, plan);
      }
      if (plan.reference !== reference || plan.destination.uid !== destination.uid || plan.destination.teamId !== destination.team.id || plan.destination.stageId !== destination.stage.id) {
        throw new Error("The connection or destination changed during this import. Restore the previous settings to reconcile it.");
      }
      if (plan.complete) throw new Error("This previously completed import is no longer visible. Review the original opportunity; a new copy will not be created automatically.");
      onProgress("Checking for an existing opportunity…");
      const recoveredId = await findCreatedLead(cfg, reference);
      if (recoveredId) plan.leadId = recoveredId;
      let newlyCreated = false;
      if (!plan.leadId) {
        if (plan.attemptedCreate) throw new Error("Opportunity creation may have completed, but it is not yet visible. Recheck status later; a second opportunity will not be created blindly.");
        onProgress("Creating your opportunity…");
        const contacts = rows(await call(cfg, "res.partner/search_read", { domain: [["email_normalized", "=", email.contactEmail.toLowerCase()]], fields: ["id"], limit: 2 }));
        const values = { name: plan.title, type: "opportunity", user_id: destination.uid, team_id: destination.team.id, stage_id: destination.stage.id,
          email_from: email.contactEmail, contact_name: email.contactName,
          description: `<p>Imported from Thunderbird.</p><p>${escapeHtml(reference)}</p>` };
        if (contacts.length === 1) values.partner_id = contacts[0].id;
        plan.leadId = recordIds(await write(cfg, "crm.lead/create", { vals_list: [values], context: QUIET_CREATE }, plan, key, "attemptedCreate"), 1)[0];
        await save(key, plan);
        newlyCreated = true;
      }
      // Verify server-computed fields before adding any email content to this record.
      await readLead(cfg, plan.leadId, destination);
      onProgress("Preserving the email and attachments…");
      const files = await ensureAttachments(cfg, email, plan, reference, key, newlyCreated);
      plan.attachmentIds = files.map(f => f.id);
      await save(key, plan);
      // The fresh global check at the start of this commit is the only
      // full-history scan. Cross-profile imports have no atomic uniqueness
      // guarantee; repeated scans cannot supply one.
      if (plan.attemptedPost) throw new Error("Posting the email may have completed. Recheck status later before repeating it.");
      let posted;
      {
        onProgress("Adding the incoming email to the conversation…");
        const returned = await write(cfg, "crm.lead/message_post", { ids: [plan.leadId], body: rewriteInlineImages(email.html, files), body_is_html: true,
          subject: email.subject, message_type: "email", author_id: false, email_from: email.from, date: email.date, message_id: `<${email.messageId}>`,
          incoming_email_to: email.to, incoming_email_cc: email.cc, attachment_ids: plan.attachmentIds,
          subtype_xmlid: "mail.mt_comment", email_add_signature: false, is_internal: false,
          partner_ids: [], outgoing_email_to: false, notify_skip_followers: true,
          context: { mail_post_autofollow: false, mail_post_autofollow_author_skip: true } }, plan, key, "attemptedPost");
        // JSON-2 returns the new mail.message recordset as an ID list. Reading
        // that exact ID avoids another global mail-history search after success.
        plan.odooMessageId = recordIds(returned, 1)[0];
        await save(key, plan);
        posted = { status: "found", model: "crm.lead", resId: plan.leadId, odooMessageId: plan.odooMessageId };
      }
      // Final readback confirms assignment and destination after automations as well.
      onProgress("Verifying the imported email, attachments and assignment…");
      await together([assertPosted(cfg, posted, plan.leadId, plan.attachmentIds, email), readLead(cfg, plan.leadId, destination)]);
      plan.complete = true;
      await save(key, plan);
      return { status: "complete", resId: plan.leadId, url: recordUrl(cfg, "crm.lead", plan.leadId) };
    },
  };
  async function attachExisting(cfg, uid, email, selected, {onProgress = () => {}, reattachDeleted = false} = {}) {
    const {model,id} = validateTarget(selected);
    const scope = accountScope(cfg,uid);
    const legacyKey = JSON.stringify([scope,email.messageId]);
    const key = JSON.stringify([scope,email.messageId,model,id]);
    try {
      onProgress("Checking the selected Odoo record…");
      const target = await readRecordTarget(cfg,{model,id},call);
      if ((typeof selected.name === "string" && selected.name !== target.name) ||
          (selected.partnerId !== undefined && selected.partnerId !== target.partnerId)) throw new Error("The selected record's reference or customer changed. Check its URL again before attaching the email.");
      const journal = (await storage.get(JOURNAL))[JOURNAL] || {};
      const legacy = journal[legacyKey];
      const matchingLegacy = legacy?.kind === "existing" && legacy.targetModel === model && legacy.leadId === id;
      if (matchingLegacy && journal[key] && (!legacy.complete || !journal[key].complete)) throw new Error("Two unfinished import histories need reconciliation. Review the earlier import before continuing.");
      for (const [entryKey,entry] of Object.entries(journal)) {
        let parts;
        try { parts = JSON.parse(entryKey); } catch { continue; }
        if (!Array.isArray(parts) || parts[0] !== scope || parts[1] !== email.messageId || entryKey === key || (entryKey === legacyKey && matchingLegacy)) continue;
        if (!entry.complete) throw new Error("This email has another unfinished import. Reconcile that import before choosing a different destination.");
      }
      let plan = journal[key] || (matchingLegacy ? legacy : null);
      if (matchingLegacy) {
        // Move the old singleton history in one storage update. Never discard
        // an uncertain write when upgrading or overwrite newer target history.
        journal[key] = plan;
        delete journal[legacyKey];
        await storage.set({[JOURNAL]:journal});
      }
      if (plan && (plan.kind !== "existing" || plan.targetModel !== model || plan.leadId !== id)) throw new Error("The import destination history is invalid. Review it before continuing.");
      const resultFor = (found, status) => ({...found,status,target,url:recordUrl(cfg,model,id)});
      if (reattachDeleted && !plan) throw new Error("The previous import changed. Check the record again.");
      if (plan?.odooMessageId) {
        const found = {status:"found",model,resId:id,odooMessageId:plan.odooMessageId};
        let deleted = false;
        try { await assertPosted(cfg,found,id,plan.attachmentIds,email,model); }
        catch (err) {
          if (err.code !== "imported_message_missing" || !plan.complete) throw err;
          if (!reattachDeleted) throw Object.assign(new Error(`The earlier imported email was deleted from ${target.kind}: ${target.name}. You can attach it again to this record.`),{canReattachDeleted:true});
          deleted = true;
        }
        if (!deleted) {
          plan.complete = true; await save(key,plan);
          return resultFor(found,"existing");
        }
        plan = null;
      }
      // A deliberate first attachment needs no mail-history search. Only an
      // uncertain post or explicit restoration needs server reconciliation.
      const needsLookup = !!plan?.attemptedPost || reattachDeleted;
      if (needsLookup) onProgress("Reconciling the earlier email on the selected record…");
      const duplicate = needsLookup ? await lookupTarget(cfg,email.messageId,{model,id}) : {status:"not_found"};
      if (duplicate.status === "found") {
        if (duplicate.model !== model || duplicate.resId !== id) throw new Error("The email lookup returned a different destination. No email was attached.");
        if (plan && !Array.isArray(plan.attachmentIds)) throw new Error("The earlier import's attachment outcome is unknown. Review the destination before continuing.");
        await assertPosted(cfg,duplicate,id,plan?.attachmentIds || [],email,model);
        plan ||= {kind:"existing",targetModel:model,leadId:id,reference:`${await importReference(email.messageId)}; ${model} ${id}`,attachmentIds:[],startedAt:new Date().toISOString()};
        plan.complete = true;plan.odooMessageId = duplicate.odooMessageId;await save(key,plan);
        return resultFor(duplicate,"existing");
      }
      if (duplicate.status !== "not_found") throw new Error("Could not determine whether this email was already imported.");
      if (plan && (plan.complete || plan.attemptedPost)) throw new Error("The previous email post is no longer visible or its outcome is uncertain. It will not be repeated blindly.");
      if (!plan) {
        plan = {kind:"existing",targetModel:model,leadId:id,reference:`${await importReference(email.messageId)}; ${model} ${id}`,startedAt:new Date().toISOString()};
        await save(key,plan);
      }
      onProgress("Adding the email's attachments to the selected record…");
      const files = await ensureAttachments(cfg,email,plan,plan.reference,key);
      plan.attachmentIds = files.map(file => file.id);await save(key,plan);
      onProgress("Posting the incoming email to the selected record…");
      const returned = await write(cfg,`${model}/message_post`,{ids:[id],body:rewriteInlineImages(email.html,files),body_is_html:true,
        subject:email.subject,message_type:"email",author_id:false,email_from:email.from,date:email.date,message_id:`<${email.messageId}>`,
        incoming_email_to:email.to,incoming_email_cc:email.cc,attachment_ids:plan.attachmentIds,subtype_xmlid:"mail.mt_comment",
        email_add_signature:false,is_internal:false,partner_ids:[],outgoing_email_to:false,notify_skip_followers:true,
        context:{mail_post_autofollow:false,mail_post_autofollow_author_skip:true,disable_attachment_import:true,mark_so_as_sent:false,mark_rfq_as_sent:false}},plan,key,"attemptedPost");
      plan.odooMessageId = recordIds(returned,1)[0];await save(key,plan);
      const found = {status:"found",model,resId:id,odooMessageId:plan.odooMessageId};
      onProgress("Verifying the email on the selected record…");
      await assertPosted(cfg,found,id,plan.attachmentIds,email,model);
      await readRecordTarget(cfg,{model,id},call);
      plan.complete = true;await save(key,plan);
      return resultFor(found,"attached");
    } catch (err) { err.recordUrl = recordUrl(cfg,model,id);throw err; }
  }
  return {
    attach: attachExisting,
    async pending(cfg, uid, messageId) { return load(JSON.stringify([accountScope(cfg, uid), messageId])); },
    async run(cfg, destination, email, options) {
      try { return await implementation.run(cfg, destination, email, options); }
      catch (err) {
        try {
          const plan = await load(JSON.stringify([accountScope(cfg, destination.uid), email.messageId]));
          if (plan?.leadId) err.recordUrl = recordUrl(cfg, plan.targetModel || "crm.lead", plan.leadId);
        } catch { /* Preserve the original failure even when journal storage is unavailable. */ }
        throw err;
      }
    },
  };
}
