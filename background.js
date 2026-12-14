// Odooify. Replaced upstream controller 2026-12-04.
// Derived from Odoo Email Connector v0.7.0 by Joerg Steffens. GPL-2.0, see LICENSE.
// Modified 2026-12-07: focused parallel checks and safe per-operation timing.
import { findMail, unifyMessageId, testOdooConnection } from "./lib/odooClient.js";
import { validateConfig, connectionDetails, currentDestination, destinationFromDetails, accountScope } from "./lib/crmConfig.js";
import { prepareEmail, omitExcludedInlineImages } from "./lib/thunderbirdMail.js";
import { createOpportunityImporter, recordUrl } from "./lib/opportunityImport.js";
import { createRequestScheduler } from "./lib/requestScheduler.js";
import { resolveRecordUrl } from "./lib/recordTargets.js";
import { getRecordSearchTypes, searchRecordTargets, recordSearchQuery } from "./lib/recordSearch.js";
import { createMessageLinkStore } from "./lib/messageLinks.js";
import { createMessageIndicators } from "./lib/messageIndicators.js";

import { createImportReviewState, emailSignature, attachmentIndices } from "./lib/importReviewState.js";

const reviewState = createImportReviewState(browser.storage.local);
const SETTINGS = ["url", "urlAlias", "db", "apikey", "crmTeamId", "crmStageId", "connectionUid", "connectionUserName"];
const sessions = new Map();
const importer = createOpportunityImporter({ storage: browser.storage.local });
const messageLinks = createMessageLinkStore(browser.storage.local);
const messageIndicators = createMessageIndicators({ browser, links: messageLinks, readConfig: linkConfig });
let busy = false;
const serverQueues = new Map();
const now = () => typeof performance !== "undefined" ? performance.now() : Date.now();
function operation(requestId) {
  const started = now();
  const requestTimings = [];
  const steps = [];
  const report = label => {
    if (typeof requestId !== "string" || !requestId || requestId.length > 100) return;
    try { Promise.resolve(browser.runtime.sendMessage({ action: "importProgress", requestId, label })).catch(() => {}); }
    catch { /* A closed review window must not change the result of an import. */ }
  };
  return {
    report,
    observe: timing => requestTimings.push(timing),
    async step(label, work) {
      report(label);
      const start = now();
      let ok = false;
      try { const result = await work(); ok = true; return result; }
      finally { steps.push({ label, durationMs: Math.max(0, Math.round(now() - start)), ok }); }
    },
    diagnostic: () => ({ elapsedMs: Math.max(0, Math.round(now() - started)), requestTimings, steps }),
  };
}
async function together(promises) {
  const results = await Promise.allSettled(promises);
  for (const result of results) if (result.status === "rejected") throw result.reason;
  return results.map(result => result.value);
}
async function config() { return validateConfig(await browser.storage.local.get(SETTINGS)); }
async function linkConfig() {
  const cfg = validateConfig(await browser.storage.local.get(SETTINGS), false);
  if (!Number.isSafeInteger(cfg.connectionUid) || cfg.connectionUid < 1) throw new Error("Test and save your Odoo connection in Settings first.");
  return cfg;
}
function normalizedHeaderId(header) {
  const id = typeof header?.headerMessageId === "string" ? unifyMessageId(header.headerMessageId) : "";
  return id && !/[\s<>]/.test(id) ? id : null;
}
async function linkedMessage(tabId, expectedMessageId) {
  if (!Number.isSafeInteger(tabId) || tabId < 0) throw new Error("Select an email in Thunderbird first.");
  const header = await browser.messageDisplay.getDisplayedMessage(tabId);
  if (!header || (expectedMessageId !== undefined && header.id !== expectedMessageId)) throw new Error("The selected email changed. Open its Odoo links again.");
  const messageId = normalizedHeaderId(header);
  if (!messageId) throw new Error("This email has no usable Message-ID for saved Odoo links.");
  const cfg = await linkConfig();
  const links = await messageLinks.list(cfg, cfg.connectionUid, messageId);
  const current = await browser.messageDisplay.getDisplayedMessage(tabId);
  const currentConfig = await linkConfig();
  if (!current || current.id !== header.id || normalizedHeaderId(current) !== messageId || accountScope(currentConfig,currentConfig.connectionUid) !== accountScope(cfg,cfg.connectionUid)) {
    throw new Error("The email or Odoo connection changed. Open the Odoo links again.");
  }
  return { messageId: header.id, links };
}
async function openLinkedRecord(tabId, expectedMessageId, model, id) {
  const result = await linkedMessage(tabId, expectedMessageId);
  const target = result.links.find(link => link.model === model && link.id === id);
  if (!target) throw new Error("No saved successful import matches this record for the selected email.");
  await browser.windows.openDefaultBrowser(target.url);
}
async function permitted(cfg) {
  const allowed = await browser.permissions.contains({ origins: [`${cfg.url}/*`] });
  if (!allowed) throw new Error("Grant access to this Odoo server by testing the connection in the add-on settings.");
  if (!serverQueues.has(cfg.url)) serverQueues.set(cfg.url, createRequestScheduler());
  cfg.requestScheduler = serverQueues.get(cfg.url);
}
function fingerprint(cfg) { return JSON.stringify(SETTINGS.map(k => cfg[k] ?? null)); }
function errorMessage(error) {
  return error?.name === "AbortError" ? "The request timed out. If an import was running, its outcome may be uncertain. Recheck this email's status before trying again." : error?.message || "The operation failed.";
}
async function notify(message) {
  await browser.notifications.create({ type: "basic", iconUrl: browser.runtime.getURL("icons/odooify-48.png"), title: "Odooify", message });
}
async function openImport(messageId, checkStatus = false, mode = "new") {
  await browser.windows.create({ url: browser.runtime.getURL(`import.html?message=${messageId}${checkStatus ? "&check=1" : ""}${mode === "existing" ? "&mode=existing" : ""}`), type: "popup", width: 680, height: 760 });
}
await browser.menus.removeAll();
browser.menus.create({ id: "elkor", title: "Odooify", contexts: ["message_list"] });
browser.menus.create({ id: "elkor-add", parentId: "elkor", title: "Push to Odoo", contexts: ["message_list"] });
browser.menus.create({ id: "elkor-attach", parentId: "elkor", title: "Attach to existing record…", contexts: ["message_list"] });
browser.menus.create({ id: "elkor-verify", parentId: "elkor", title: "Check Odoo status", contexts: ["message_list"] });
browser.menus.create({ id: "elkor-settings", parentId: "elkor", title: "Settings", contexts: ["message_list"] });
browser.menus.onShown.addListener(async info => {
  const single = info.selectedMessages?.messages?.length === 1 && !info.selectedMessages?.id;
  try {
    await browser.menus.update("elkor-add", { enabled: single });
    await browser.menus.update("elkor-attach", { enabled: single });
    await browser.menus.update("elkor-verify", { enabled: single });
    await browser.menus.refresh();
  } catch (err) { console.warn("Elkor menu update failed:", errorMessage(err)); }
});
browser.menus.onClicked.addListener(async info => {
  try {
    if (info.menuItemId === "elkor-settings") return await browser.runtime.openOptionsPage();
    if (!["elkor-add", "elkor-attach", "elkor-verify"].includes(info.menuItemId)) return;
    const selected = info.selectedMessages;
    if (selected?.messages?.length !== 1 || selected.id) throw new Error("Select exactly one email to use this action.");
    await openImport(selected.messages[0].id, info.menuItemId === "elkor-verify", info.menuItemId === "elkor-attach" ? "existing" : "new");
  } catch (err) { await notify(errorMessage(err)); }
});
browser.messageDisplayAction?.onClicked.addListener(async tab => {
  try {
    const result = await linkedMessage(tab.id);
    if (result.links.length === 1) {
      const target = result.links[0];
      await openLinkedRecord(tab.id, result.messageId, target.model, target.id);
    } else if (result.links.length > 1) {
      // A second destination may have completed since this button was painted.
      await browser.windows.create({ url: browser.runtime.getURL(`messageLinks.html?tab=${tab.id}`), type: "popup", width: 420, height: 500 });
    } else {
      await messageIndicators.refreshTab(tab.id);
      await notify("No saved successful Odoo import was found for this email.");
    }
  } catch (err) { await notify(errorMessage(err)); }
});
await messageIndicators.start();

async function currentIdentity(cfg) {
  const context = await testOdooConnection(cfg);
  if (context.uid !== cfg.connectionUid) throw new Error("The connected Odoo user changed. Test and save the settings again.");
  return {uid:context.uid,userName:cfg.connectionUserName || `Odoo user ${context.uid}`};
}
async function prepare(messageId, op, checkStatus = false, mode = "new") {
  const cfg = await config();
  cfg.onRequestTiming = op.observe;
  await permitted(cfg);
  const header = await browser.messages.get(messageId);
  const earlyId = typeof header.headerMessageId === "string" ? unifyMessageId(header.headerMessageId) : null;
  const usableId = earlyId && !/[\s<>]/.test(earlyId) ? earlyId : null;
  const emailWork = op.step("Reading the selected email and its attachments…", () => prepareEmail(browser, messageId, header));
  const [destination, email, existing] = await together([
    op.step(mode === "existing" ? "Checking your Odoo account…" : "Checking your Odoo account and CRM destination…", () => mode === "existing" ? currentIdentity(cfg) : currentDestination(cfg)),
    emailWork,
    checkStatus && mode !== "existing" ? op.step("Checking whether this email already exists in Odoo…", async () => findMail(cfg, usableId || (await emailWork).messageId)) : Promise.resolve({ status: "unchecked" }),
  ]);
  if (usableId && email.messageId !== usableId) throw new Error("Thunderbird reported inconsistent Message-IDs. Refresh the selected email before importing it.");
  const pending = await importer.pending(cfg, destination.uid, email.messageId);
  const token = crypto.randomUUID();
  if (sessions.size >= 8) sessions.delete(sessions.keys().next().value);
  const session = { mode, destination, email, thunderbirdMessageId: messageId, signature:await emailSignature(email), fingerprint: fingerprint(cfg), createdAt: Date.now(), scope: accountScope(cfg, destination.uid) };
  const savedReview = await reviewState.view(session);
  if (pending && !pending.complete && savedReview.selectedAttachments === null) savedReview.selectionNotice="This earlier import predates saved attachment choices. Review its existing attachments in Odoo before continuing.";
  sessions.set(token, session);
  return { ...savedReview, token, subject: email.subject, from: email.from, replyTo: email.contactEmail, date: email.date,
    attachments: email.attachments.map(f => ({ name: f.name, size: f.size, inline:f.inline === true })), hasReferences: email.hasReferences,
    owner: destination.userName, team: destination.team?.name || "", stage: destination.stage?.name || "", server: cfg.url,
    recoverable: !!pending && !pending.complete,
    existing: existing.status === "found" ? { ...existing, url: existing.model && existing.resId ? recordUrl(cfg, existing.model, existing.resId) : null } : null };
}
async function checkRecordTarget(token, input, op) {
  if (busy) throw new Error("Wait for the current import to finish before changing destinations.");
  const session = sessions.get(token);
  if (!session || session.mode !== "existing" || Date.now() - session.createdAt > 30*60*1000) throw new Error("This review expired. Open Attach to existing record again.");
  session.target = null;
  session.targetUrl = null;
  const validation = crypto.randomUUID();session.targetValidation = validation;
  const cfg = await config();cfg.onRequestTiming = op.observe;
  if (fingerprint(cfg) !== session.fingerprint) throw new Error("The connection settings changed. Open the review again.");
  await permitted(cfg);
  const identity = await currentIdentity(cfg);
  if (accountScope(cfg,identity.uid) !== session.scope) throw new Error("The Odoo account changed. Open the review again.");
  const targetUrl = String(input || "").trim();
  const target = await op.step("Reading the selected Odoo record…", () => resolveRecordUrl(cfg,targetUrl));
  if (sessions.get(token) !== session || session.targetValidation !== validation) throw new Error("This destination check was superseded. Check the URL again.");
  session.target = target;session.targetUrl = targetUrl;
  try {return {target,...await reviewState.checkTarget(session)};}
  catch (err) {session.target=null;session.targetUrl=null;throw err;}
}
async function searchSession(token, op) {
  if (busy) throw new Error("Wait for the current import to finish before searching destinations.");
  const session = reviewedSession(token);
  if (session.mode !== "existing") throw new Error("Open Attach to existing record to search destinations.");
  const cfg = await config();cfg.onRequestTiming = op.observe;
  if (fingerprint(cfg) !== session.fingerprint) throw new Error("The connection settings changed. Open the review again.");
  await permitted(cfg);
  const identity = await currentIdentity(cfg);
  if (accountScope(cfg,identity.uid) !== session.scope) throw new Error("The Odoo account changed. Open the review again.");
  return {session,cfg};
}
async function verifySearchSession(token, session) {
  if (reviewedSession(token) !== session || fingerprint(await config()) !== session.fingerprint) throw new Error("The review or connection settings changed. Open the review again.");
}
async function recordSearchCatalog(session, cfg, op) {
  if (!session.searchCatalog) session.searchCatalog = await op.step("Loading searchable Odoo record types…", () => getRecordSearchTypes(cfg));
  return session.searchCatalog;
}
async function discoverRecordSearch(token, op) {
  const {session,cfg} = await searchSession(token,op);
  const catalog = await recordSearchCatalog(session,cfg,op);
  await verifySearchSession(token,session);
  return catalog;
}
async function searchRecords(token, query, model, op) {
  // Reject an empty/oversized search before making any Odoo request.
  const normalized = recordSearchQuery(query);
  const {session,cfg} = await searchSession(token,op);
  const catalog = await recordSearchCatalog(session,cfg,op);
  const result = await op.step("Searching Odoo records…", () => searchRecordTargets(cfg,{query:normalized,model,catalog}));
  await verifySearchSession(token,session);
  return result;
}
function reviewedSession(token) {
  const session = sessions.get(token);
  if (!session || Date.now()-session.createdAt > 30*60*1000) throw new Error("This review expired. Open Push to Odoo again.");
  return session;
}
async function localReviewSession(token) {
  const session = reviewedSession(token), cfg = await config();
  if (fingerprint(cfg) !== session.fingerprint) throw new Error("The settings changed after this review. Open Push to Odoo again.");
  return session;
}
async function unfinished(session) {
  const journal = (await browser.storage.local.get("elkorImportJournal")).elkorImportJournal || {};
  return Object.entries(journal).some(([key,entry]) => {
    let parts;try {parts=JSON.parse(key);} catch {return false;}
    return parts[0] === session.scope && parts[1] === session.email.messageId && !entry.complete;
  });
}
async function commit(token, title, op, reimportDeleted = false, requestedUrl = "", reattachDeleted = false, selectedAttachments, checkedAttachments, removeAttachments) {
  if (busy) throw new Error("Another import is running. Wait for its result before continuing.");
  busy = true;
  let session, cfg, begun=false;
  try {
    session = reviewedSession(token);
    if (session.completed) throw new Error("This import is complete. Open a new review before importing again.");
    const saved = await reviewState.view(session);
    const indices = attachmentIndices(selectedAttachments === undefined ? (saved.selectedAttachments ?? session.email.attachments.map((_,i) => i)) : selectedAttachments,session.email.attachments.length);
    const files = session.email.attachments.filter((_,i) => indices.includes(i));
    const email = {...session.email,attachments:files,html:omitExcludedInlineImages(session.email.html,session.email.attachments,files)};
    cfg = await config();cfg.onRequestTiming=op.observe;
    if (fingerprint(cfg) !== session.fingerprint) throw new Error("The settings changed after this review. Open Push to Odoo again.");
    await permitted(cfg);
    const input = {selectedAttachments:indices,checkedAttachments:checkedAttachments ?? indices,removeAttachments:removeAttachments === true};
    let result;
    if (session.mode === "existing") {
      const selected=session.target;
      if (!selected || String(requestedUrl).trim() !== session.targetUrl) throw new Error("Check the pasted record URL before attaching the email.");
      const identity=await op.step("Rechecking your Odoo account...",() => currentIdentity(cfg));
      if (accountScope(cfg,identity.uid) !== session.scope) throw new Error("The Odoo account changed. Open the review again.");
      await reviewState.begin(session,input);begun=true;
      result=await op.step("Attaching and verifying the email...",() => importer.attach(cfg,identity.uid,email,selected,{onProgress:op.report,reattachDeleted}));
    } else {
      const destination=await op.step("Rechecking your Odoo account and CRM destination...",() => currentDestination(cfg));
      if (accountScope(cfg,destination.uid) !== session.scope) throw new Error("The Odoo account changed. Open Push to Odoo again.");
      await reviewState.begin(session,input);begun=true;
      result=await op.step("Importing and verifying the opportunity...",() => importer.run(cfg,destination,email,{title,onProgress:op.report,reimportDeleted}));
    }
    // A submitted retry title may differ from the original record's name. Use
    // its verified identifier rather than presenting that draft as its name.
    const resultModel=result.model || (result.status === "complete" ? "crm.lead" : null);
    const target=result.target || (resultModel && Number.isSafeInteger(result.resId) && result.resId>0 ? {model:resultModel,id:result.resId,kind:resultModel === "crm.lead" ? "Opportunity" : resultModel,name:`#${result.resId}`} : null);
    const url=target ? recordUrl(cfg,target.model,target.id) : result.url || "";
    let display={};
    try {display=await reviewState.finish(session,{outcome:result.status === "existing" ? "Already imported" : "Imported",target,url});}
    catch {display.reviewWarning="The import succeeded, but local history could not be updated.";}
    if (session.mode !== "existing") session.completed=true;
    const warnings = [display.reviewWarning].filter(Boolean);
    if (target) {
      try { await messageLinks.remember(cfg,session.destination.uid,email.messageId,target); }
      catch { warnings.push("The import succeeded, but its local record link could not be saved."); }
      try {
        const marked = await messageIndicators.markMessage(session.thunderbirdMessageId,email.messageId);
        if (marked === false) warnings.push("The import succeeded. Reopen the email to apply its Pushed to Odoo tag.");
      }
      catch { warnings.push("The import succeeded, but Thunderbird could not apply the Pushed to Odoo tag. Reopen the email to retry."); }
      try { await messageIndicators.refreshAll(); }
      catch { warnings.push("Reopen the email to refresh its Open in Odoo button."); }
    }
    if (warnings.length) display.reviewWarning=warnings.join("\n");
    return {...result,...display};
  } catch (err) {
    if (session) {
      try {
        const keepLocked=begun && await unfinished(session);
        const target=session.mode === "existing" ? session.target : null;
        const url=target ? recordUrl(cfg || {url:new URL(JSON.parse(session.scope)[0]).origin},target.model,target.id) : err.recordUrl || "";
        err.reviewState=begun ? await reviewState.finish(session,{keepLocked,outcome:"Needs review",target,url}) : await reviewState.view(session);
      } catch { /* Keep the pre-write selection locked when storage outcome is unknown. */ }
    }
    throw err;
  } finally {busy=false;}
}

export async function handleMessage(msg) {
  const op = ["prepareImport", "importOpportunity", "checkRecordTarget", "getRecordSearchTypes", "searchRecordTargets"].includes(msg.action) ? operation(msg.requestId) : null;
  try {
    if (msg.action === "getMessageLinks") return {ok:true,...await linkedMessage(msg.tabId)};
    if (msg.action === "openMessageLink") {
      if (!Number.isSafeInteger(msg.messageId) || msg.messageId < 1) throw new Error("Select an email in Thunderbird first.");
      await openLinkedRecord(msg.tabId,msg.messageId,msg.model,msg.id);
      return {ok:true};
    }
    if (msg.action === "testConnection") {
      const cfg = validateConfig(msg.config, false);
      await permitted(cfg);
      return { ok: true, ...await connectionDetails(cfg) };
    }
    if (msg.action === "saveConfig") {
      if (busy) throw new Error("Wait for the current import to finish before changing settings.");
      const cfg = validateConfig(msg.config);
      await permitted(cfg);
      const details = await connectionDetails(cfg);
      destinationFromDetails(cfg, details);
      await browser.storage.local.set({ url: cfg.url, urlAlias: cfg.urlAlias, db: cfg.db, apikey: cfg.apikey,
        crmTeamId: cfg.crmTeamId, crmStageId: cfg.crmStageId, connectionUid: details.uid, connectionUserName: details.userName });
      sessions.clear();
      return { ok: true };
    }
    if (msg.action === "prepareImport") {
      if (!Number.isSafeInteger(msg.messageId) || msg.messageId < 1) throw new Error("No selected Thunderbird message.");
      return { ok: true, ...await prepare(msg.messageId, op, msg.checkStatus === true, msg.mode === "existing" ? "existing" : "new"), diagnostic: op.diagnostic() };
    }
    if (msg.action === "saveAttachmentSelection") {
      if (busy) throw new Error("Wait for the current import to finish before changing attachment choices.");
      return {ok:true,...await reviewState.save(await localReviewSession(msg.token),msg)};
    }
    if (msg.action === "getImportHistory") return {ok:true,...await reviewState.view(await localReviewSession(msg.token))};
    if (msg.action === "clearImportHistory") return {ok:true,...await reviewState.clearHistory(await localReviewSession(msg.token))};
    if (msg.action === "getRecordSearchTypes") return {ok:true,...await discoverRecordSearch(msg.token,op),diagnostic:op.diagnostic()};
    if (msg.action === "searchRecordTargets") return {ok:true,...await searchRecords(msg.token,msg.query,msg.model,op),diagnostic:op.diagnostic()};
    if (msg.action === "checkRecordTarget") return {ok:true,...await checkRecordTarget(msg.token,msg.url,op),diagnostic:op.diagnostic()};
    if (msg.action === "importOpportunity") return { ok: true, ...await commit(msg.token, String(msg.title || ""), op, msg.reimportDeleted === true, msg.targetUrl, msg.reattachDeleted === true, msg.selectedAttachments, msg.checkedAttachments, msg.removeAttachments), diagnostic: op.diagnostic() };
    if (msg.action === "openSettings") { await browser.runtime.openOptionsPage(); return { ok: true }; }
    return undefined;
  } catch (err) { return { ...(err.reviewState || {}), ok: false, error: errorMessage(err), canReimportDeleted:err.canReimportDeleted === true, canReattachDeleted:err.canReattachDeleted === true, url: err.canReimportDeleted ? null : err.recordUrl || null,
    uncertain: msg.action === "importOpportunity", ...(op ? { diagnostic: op.diagnostic() } : {}) }; }
}
browser.runtime.onMessage.addListener(handleMessage);
