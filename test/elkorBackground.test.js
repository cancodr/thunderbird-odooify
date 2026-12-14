// Elkor controller regression tests, added 2026-12-04. GPL-2.0; see LICENSE.
// Updated 2026-12-07 for focused parallel destination checks and direct post confirmation.
// These exercise the real controller, MIME preparation, and JSON-2 client.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { File } from "node:buffer";
import { createFakeBrowser } from "./helpers/fakeBrowser.js";

const CONFIG = {
  url: "https://elkor-test.example.invalid",
  db: "test-db",
  apikey: "local-test-key",
  crmTeamId: 3,
  crmStageId: 7,
  connectionUid: 2,
  connectionUserName: "Paul Test",
};
const realFetch = globalThis.fetch;
const realNow = Date.now;
const realDebug = console.debug;
let loadCount = 0;

afterEach(() => {
  globalThis.fetch = realFetch;
  Date.now = realNow;
  console.debug = realDebug;
  delete globalThis.browser;
  delete globalThis.messenger;
});

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

async function bounded(promise, milliseconds = 1500) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("Expected independent operations did not overlap")), milliseconds);
    })]);
  } finally { clearTimeout(timer); }
}

async function loadBackground({ storage = CONFIG, routes = {}, allowHost = true, reader = false } = {}) {
  const fb = createFakeBrowser({ storage });
  const requests = [];
  const permissions = [];
  const opened = [];
  const notifications = [];
  const openedRecords = [];
  const displayed = new Map();
  const toolbar = [];
  const tagUpdates = [];
  let mimeReads = 0;
  const server = { uid: 2 };
  const handlers = {
    "res.users/context_get": () => ({ uid: server.uid }),
    "res.users/read": () => [{ id: server.uid, name: "Paul Test", login: "paul@example.invalid" }],
    "crm.team/search_read": () => [{ id: 3, name: "Sales" }],
    "crm.stage/search_read": () => [{ id: 7, name: "New", team_ids: [3] }],
    "crm.team/read": () => [{ id: 3, name: "Sales", use_opportunities: true, active: true }],
    "crm.stage/read": () => [{ id: 7, name: "New", team_ids: [3] }],
    "mail.message/search_read": () => [],
    ...routes,
  };
  globalThis.fetch = async (url, options) => {
    const route = String(url).split("/json/2/")[1];
    const body = JSON.parse(options.body);
    requests.push({ url: String(url), route, body });
    const handler = handlers[route];
    assert.ok(handler, `Unexpected JSON-2 operation: ${route}`);
    try {
      const data = await handler(body);
      return { ok: true, status: 200, text: async () => JSON.stringify(data) };
    } catch (error) {
      return { ok: false, status: 500, text: async () => JSON.stringify({ message: error.message }) };
    }
  };
  fb.browser.permissions.contains = async request => {
    permissions.push(structuredClone(request));
    return allowHost;
  };
  fb.browser.windows.create = async options => { opened.push(options); return { id: opened.length }; };
  fb.browser.windows.openDefaultBrowser = async url => { openedRecords.push(url); };
  fb.browser.notifications.create = async options => { notifications.push(options); return "notification"; };
  fb.browser.runtime.openOptionsPage = async () => { opened.push({ options: true }); };
  fb.browser.messages = {
    get: async id => ({ id, headerMessageId: `request-${id}@example.invalid`, subject: "Power meter enquiry", author: "Client <client@example.invalid>", date: new Date("2026-12-04T15:00:00Z"), headersOnly: false }),
    getFull: async id => {
      mimeReads++;
      return {
        contentType: "message/rfc822", partName: "", decryptionStatus: "none",
        headers: { "message-id": [`<request-${id}@example.invalid>`], from: ["Client <client@example.invalid>"], to: ["paul@example.invalid"] },
        parts: [{ contentType: "text/plain", partName: "1", body: "Please quote a power meter.", headers: {} }],
      };
    },
    getRaw: async id => new File([`Message-ID: <request-${id}@example.invalid>\r\n\r\nPlease quote a power meter.`], "email.eml"),
    listAttachments: async () => [],
  };
  fb.browser.messengerUtilities = { parseMailboxString: async () => [{ name: "Client", email: "client@example.invalid" }] };
  if (reader) {
    fb.browser.messageDisplay = {
      getDisplayedMessage: async tabId => displayed.get(tabId) || null,
      onMessagesDisplayed: createFakeBrowser().browser.menus.onShown,
    };
    fb.browser.tabs = {query:async () => [...displayed.keys()].map(id => ({id})),onRemoved:createFakeBrowser().browser.menus.onShown};
    fb.browser.messageDisplayAction = {onClicked:createFakeBrowser().browser.menus.onShown};
    for (const method of ["enable","disable","setLabel","setTitle","setPopup","setBadgeText","setBadgeBackgroundColor"]) {
      fb.browser.messageDisplayAction[method]=async details => { toolbar.push({method,details}); };
    }
    const tags = [];
    const headerTags = new Map();
    const getHeader = fb.browser.messages.get;
    fb.browser.messages.get = async id => ({...await getHeader(id),tags:headerTags.get(id) || []});
    fb.browser.messages.tags = {list:async () => [...tags],create:async (key,tag,color) => {tags.push({key,tag,color});return key;}};
    fb.browser.messages.update = async (id,properties) => {headerTags.set(id,[...properties.tags]);tagUpdates.push({id,properties});};
  }
  globalThis.browser = fb.browser;
  globalThis.messenger = fb.browser;
  console.debug = () => {};
  const module = await import(`../background.js?elkor-background-test=${++loadCount}`);
  return { ...fb, requests, permissions, opened, openedRecords, displayed, toolbar, tagUpdates, notifications, handlers, server, handle: module.handleMessage, mimeReads: () => mimeReads };
}

function writes(fb) {
  return fb.requests.filter(request => /\/(?:create|write|message_post|message_process|generate_access_token)$/.test(request.route));
}

async function review(fb, messageId = 1, requestId) {
  const result = await fb.handle({ action: "prepareImport", messageId, requestId });
  assert.equal(result.ok, true, result.error);
  assert.equal(typeof result.token, "string");
  return result;
}

function assertSafeDiagnostic(diagnostic, requests) {
  assert.equal(typeof diagnostic.elapsedMs, "number");
  assert.ok(Number.isFinite(diagnostic.elapsedMs) && diagnostic.elapsedMs >= 0);
  assert.ok(Array.isArray(diagnostic.steps) && diagnostic.steps.length > 0);
  assert.equal(diagnostic.requestTimings.length, requests.length);
  assert.deepEqual(diagnostic.requestTimings.map(timing => timing.route).sort(), requests.map(request => request.route).sort());
  for (const timing of diagnostic.requestTimings) {
    assert.deepEqual(Object.keys(timing).sort(), ["durationMs", "ok", "route"]);
    assert.equal(typeof timing.route, "string");
    assert.equal(typeof timing.ok, "boolean");
    assert.ok(Number.isFinite(timing.durationMs) && timing.durationMs >= 0);
  }
  for (const step of diagnostic.steps) {
    assert.deepEqual(Object.keys(step).sort(), ["durationMs", "label", "ok"]);
    assert.equal(typeof step.label, "string");
    assert.equal(typeof step.ok, "boolean");
    assert.ok(Number.isFinite(step.durationMs) && step.durationMs >= 0);
  }
  const serialized = JSON.stringify(diagnostic);
  for (const forbidden of [CONFIG.apikey, CONFIG.url, "client@example.invalid", "request-1@example.invalid", "Power meter enquiry", "Please quote a power meter."]) {
    assert.ok(!serialized.includes(forbidden), `diagnostic leaked ${forbidden}`);
  }
}

test("menu permits one complete selection and rejects multiple or paged selections", async () => {
  const fb = await loadBackground();
  assert.equal(fb.menus.get("elkor-add").title, "Push to Odoo");
  for (const selectedMessages of [{ messages: [] }, { messages: [{ id: 1 }, { id: 2 }] }, { messages: [{ id: 1 }], id: "more-results" }]) {
    await fb.browser.menus.onShown.fire({ selectedMessages });
    assert.equal(fb.menus.get("elkor-add").enabled, false);
    assert.equal(fb.menus.get("elkor-verify").enabled, false);
  }
  await fb.browser.menus.onShown.fire({ selectedMessages: { messages: [{ id: 1 }], id: null } });
  assert.equal(fb.menus.get("elkor-add").enabled, true);
  await fb.browser.menus.onClicked.fire({ menuItemId: "elkor-add", selectedMessages: { messages: [{ id: 1 }, { id: 2 }] } });
  assert.equal(fb.opened.length, 0);
  assert.match(fb.notifications[0].message, /Select exactly one email/);
  await fb.browser.menus.onClicked.fire({ menuItemId: "elkor-add", selectedMessages: { messages: [{ id: 1 }] } });
  assert.match(fb.opened[0].url, /import\.html\?message=1$/);
  assert.equal(fb.requests.length, 0, "opening the review performs no Odoo request before its page asks");
});

test("prepare reports a failed duplicate lookup without caching absence or writing", async () => {
  const fb = await loadBackground({ routes: { "mail.message/search_read": () => { throw new Error("Message lookup denied"); } } });
  const result = await fb.handle({ action: "prepareImport", messageId: 1, checkStatus:true });
  assert.equal(result.ok, false);
  assert.match(result.error, /Message lookup denied/);
  assert.equal(result.token, undefined);
  assert.equal(writes(fb).length, 0);
  assert.equal(fb.storage.elkorImportJournal, undefined);
  assert.equal(fb.storage.odooMailCache, undefined);
});

test("host checks use only the normalized configured origin", async () => {
  const fb = await loadBackground();
  const result = await fb.handle({ action: "testConnection", config: { ...CONFIG, url: `${CONFIG.url}/odoo` } });
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(fb.permissions, [{ origins: [`${CONFIG.url}/*`] }]);
  assert.ok(fb.requests.every(request => request.url.startsWith(`${CONFIG.url}/json/2/`)));
});

test("missing exact host permission prevents contact with Odoo", async () => {
  const fb = await loadBackground({ allowHost: false });
  const result = await fb.handle({ action: "prepareImport", messageId: 1 });
  assert.equal(result.ok, false);
  assert.match(result.error, /Grant access to this Odoo server/);
  assert.deepEqual(fb.permissions, [{ origins: [`${CONFIG.url}/*`] }]);
  assert.equal(fb.requests.length, 0);
  assert.equal(writes(fb).length, 0);
});

test("a changed authenticated user prevents preparing an import", async () => {
  const fb = await loadBackground({ storage: { ...CONFIG, connectionUid: 99 } });
  const result = await fb.handle({ action: "prepareImport", messageId: 1 });
  assert.equal(result.ok, false);
  assert.match(result.error, /connected Odoo user changed/);
  assert.equal(result.token, undefined);
  assert.equal(fb.storage.elkorImportJournal, undefined);
  assert.equal(writes(fb).length, 0);
});

test("saving settings binds them to the authenticated account rather than a supplied user ID", async () => {
  const fb = await loadBackground({ storage: {} });
  const result = await fb.handle({ action: "saveConfig", config: { ...CONFIG, connectionUid: 999, connectionUserName: "Wrong user", url: `${CONFIG.url}/odoo` } });
  assert.deepEqual(result, { ok: true });
  assert.equal(fb.storage.connectionUid, 2);
  assert.equal(fb.storage.connectionUserName, "Paul Test");
  assert.equal(fb.storage.url, CONFIG.url);
  assert.equal(writes(fb).length, 0, "connection setup performs only remote reads");
});

test("saving settings preserves one alias, persists multiple normalized aliases and clears removed aliases", async () => {
  const fb = await loadBackground();
  let result = await fb.handle({ action: "saveConfig", config: { ...CONFIG, urlAlias: "https://hub.example.invalid/odoo/" } });
  assert.deepEqual(result, { ok: true });
  assert.equal(fb.storage.urlAlias, "https://hub.example.invalid");
  result = await fb.handle({ action: "saveConfig", config: { ...CONFIG,
    urlAlias: " https://HUB.example.invalid/odoo/ , https://portal.example.invalid/ , https://hub.example.invalid, ",
  } });
  assert.deepEqual(result, { ok: true });
  assert.equal(fb.storage.urlAlias, "https://hub.example.invalid, https://portal.example.invalid");
  result = await fb.handle({ action: "saveConfig", config: { ...CONFIG, urlAlias: "" } });
  assert.deepEqual(result, { ok: true });
  assert.equal(fb.storage.urlAlias, "");
  assert.ok(fb.permissions.every(request => JSON.stringify(request) === JSON.stringify({ origins: [`${CONFIG.url}/*`] })));
  assert.ok(fb.requests.every(request => request.url.startsWith(`${CONFIG.url}/json/2/`)));
  assert.equal(writes(fb).length, 0);
});

test("invalid and expired review tokens perform no remote writes", async () => {
  const fb = await loadBackground();
  const invalid = await fb.handle({ action: "importOpportunity", token: "unknown", title: "Enquiry" });
  assert.equal(invalid.ok, false);
  assert.match(invalid.error, /review expired/);
  assert.equal(fb.requests.length, 0);
  const prepared = await review(fb);
  const requestCount = fb.requests.length;
  const future = Date.now() + 31 * 60 * 1000;
  Date.now = () => future;
  const expired = await fb.handle({ action: "importOpportunity", token: prepared.token, title: "Enquiry" });
  assert.equal(expired.ok, false);
  assert.match(expired.error, /review expired/);
  assert.equal(fb.requests.length, requestCount);
  assert.equal(writes(fb).length, 0);
});

test("changing settings after review blocks import before any Odoo write", async () => {
  const fb = await loadBackground();
  const prepared = await review(fb);
  const requestCount = fb.requests.length;
  await fb.browser.storage.local.set({ apikey: "different-key" });
  const result = await fb.handle({ action: "importOpportunity", token: prepared.token, title: "Enquiry" });
  assert.equal(result.ok, false);
  assert.match(result.error, /settings changed after this review/);
  assert.equal(fb.requests.length, requestCount);
  assert.equal(writes(fb).length, 0);
});

test("a changed Odoo identity between review and commit blocks import", async () => {
  const fb = await loadBackground();
  const prepared = await review(fb);
  fb.server.uid = 3;
  const result = await fb.handle({ action: "importOpportunity", token: prepared.token, title: "Enquiry" });
  assert.equal(result.ok, false);
  assert.match(result.error, /Odoo account changed|connected Odoo user changed/);
  assert.equal(writes(fb).length, 0);
});

test("an in-flight import rejects concurrent imports and settings changes, then unlocks after error", async () => {
  const fb = await loadBackground();
  const prepared = await review(fb);
  const entered = deferred();
  const release = deferred();
  fb.handlers["res.users/context_get"] = async () => {
    entered.resolve();
    await release.promise;
    throw new Error("Temporary identity failure");
  };
  const first = fb.handle({ action: "importOpportunity", token: prepared.token, title: "Enquiry" });
  await entered.promise;
  try {
    const concurrent = await fb.handle({ action: "importOpportunity", token: prepared.token, title: "Enquiry" });
    assert.equal(concurrent.ok, false);
    assert.match(concurrent.error, /Another import is running/);
    const settings = await fb.handle({ action: "saveConfig", config: CONFIG });
    assert.equal(settings.ok, false);
    assert.match(settings.error, /current import to finish/);
  } finally { release.resolve(); }
  const failed = await first;
  assert.equal(failed.ok, false);
  assert.match(failed.error, /Temporary identity failure/);
  fb.handlers["res.users/context_get"] = () => ({ uid: 2 });
  fb.handlers["mail.message/search_read"] = () => [{ id: 90, message_id: "<request-1@example.invalid>", model: "crm.lead", res_id: 42 }];
  const recovered = await fb.handle({ action: "importOpportunity", token: prepared.token, title: "Enquiry" });
  assert.equal(recovered.ok, true, recovered.error);
  assert.equal(recovered.status, "existing");
  assert.equal(writes(fb).length, 0, "existing email is opened rather than imported again");
});

test("review revalidates just the saved team and stage without catalog or user-name reloads", async () => {
  const fb = await loadBackground();
  const prepared = await review(fb);
  assert.equal(prepared.owner, CONFIG.connectionUserName);
  const routes = fb.requests.map(request => request.route);
  assert.ok(routes.includes("res.users/context_get"));
  assert.ok(routes.includes("crm.team/read"));
  assert.ok(routes.includes("crm.stage/read"));
  assert.ok(!routes.includes("res.users/read"));
  assert.ok(!routes.includes("crm.team/search_read"));
  assert.ok(!routes.includes("crm.stage/search_read"));
  assert.deepEqual(fb.requests.find(request => request.route === "crm.team/read").body.ids, [CONFIG.crmTeamId]);
  assert.deepEqual(fb.requests.find(request => request.route === "crm.stage/read").body.ids, [CONFIG.crmStageId]);
  assert.equal(writes(fb).length, 0);
});

test("review reads MIME while server requests remain serialized", async () => {
  const identityStarted = deferred();
  const mimeStarted = deferred();
  const lookupStarted = deferred();
  const release = deferred();
  const fb = await loadBackground({ routes: {
    "res.users/context_get": async () => { identityStarted.resolve(); await release.promise; return { uid: 2 }; },
    "mail.message/search_read": async () => { lookupStarted.resolve(); await release.promise; return []; },
  } });
  const getFull = fb.browser.messages.getFull;
  fb.browser.messages.getFull = async (...args) => { mimeStarted.resolve(); return getFull(...args); };
  const preparing = fb.handle({ action: "prepareImport", messageId: 1 });
  try {
    await bounded(Promise.all([identityStarted.promise, mimeStarted.promise]));
    assert.equal(writes(fb).length, 0);
    assert.equal(fb.requests.some(request => request.route === "mail.message/search_read"), false);
  } finally { release.resolve(); }
  assert.equal((await preparing).ok, true);
});

test("commit revalidates its destination before taking a fresh global duplicate snapshot", async () => {
  const fb = await loadBackground();
  const prepared = await review(fb);
  const identityStarted = deferred();
  const lookupStarted = deferred();
  const releaseIdentity = deferred();
  const releaseLookup = deferred();
  const before = fb.requests.length;
  fb.handlers["res.users/context_get"] = async () => { identityStarted.resolve(); await releaseIdentity.promise; return { uid: 2 }; };
  fb.handlers["mail.message/search_read"] = async () => {
    lookupStarted.resolve();
    await releaseLookup.promise;
    return [{ id: 90, message_id: "<request-1@example.invalid>", model: "sale.order", res_id: 42 }];
  };
  const committing = fb.handle({ action: "importOpportunity", token: prepared.token, title: "Enquiry" });
  let finished = false;
  committing.then(() => { finished = true; });
  try {
    await bounded(identityStarted.promise);
    assert.equal(fb.requests.slice(before).filter(request => request.route === "mail.message/search_read").length, 0, "a slow destination check must not stale the commit's duplicate snapshot");
    assert.equal(finished, false, "identity is still unconfirmed");
    assert.equal(writes(fb).length, 0);
    releaseIdentity.resolve();
    await bounded(lookupStarted.promise);
    assert.equal(finished, false, "the fresh duplicate snapshot is still pending");
    assert.equal(writes(fb).length, 0);
  } finally { releaseLookup.resolve(); releaseIdentity.resolve(); }
  const result = await committing;
  assert.equal(result.ok, true, result.error);
  assert.equal(result.status, "existing");
  assert.match(result.url, /sale.order\/42$/);
  assert.equal(fb.requests.slice(before).filter(request => request.route === "mail.message/search_read").length, 1, "take one fresh service duplicate snapshot after destination validation");
  assert.equal(writes(fb).length, 0);
});

test("a commit lookup timeout prevents creation and keeps the review retryable", async () => {
  const fb = await loadBackground();
  const prepared = await review(fb);
  const before = fb.requests.length;
  fb.handlers["mail.message/search_read"] = () => { throw new Error("Global duplicate lookup timed out"); };
  const result = await fb.handle({ action: "importOpportunity", token: prepared.token, title: "Enquiry" });
  assert.equal(result.ok, false);
  assert.match(result.error, /Global duplicate lookup timed out/);
  assert.equal(fb.requests.slice(before).filter(request => request.route === "mail.message/search_read").length, 1);
  assert.equal(writes(fb).length, 0);
  assert.equal(fb.storage.elkorImportJournal, undefined);
  fb.handlers["mail.message/search_read"] = () => [{ id: 91, message_id: "<request-1@example.invalid>", model: "crm.lead", res_id: 43 }];
  assert.equal((await fb.handle({ action: "importOpportunity", token: prepared.token, title: "Enquiry" })).status, "existing");
});

test("an archived saved sales team prevents importing even when it remains readable", async () => {
  const fb = await loadBackground({ routes: { "crm.team/read": () => [{ id: 3, name: "Archived Sales", use_opportunities: true, active: false }] } });
  const result = await fb.handle({ action: "prepareImport", messageId: 1 });
  assert.equal(result.ok, false);
  assert.match(result.error, /team.*no longer available/i);
  assert.equal(writes(fb).length, 0);
});

test("inconsistent summary and MIME Message-IDs fail closed before any writes", async () => {
  const fb = await loadBackground();
  const getFull = fb.browser.messages.getFull;
  fb.browser.messages.getFull = async (...args) => {
    const full = await getFull(...args);
    full.headers["message-id"] = ["<different-original@example.invalid>"];
    return full;
  };
  const result = await fb.handle({ action: "prepareImport", messageId: 1 });
  assert.equal(result.ok, false);
  assert.match(result.error, /inconsistent Message-IDs/);
  assert.equal(result.token, undefined);
  assert.equal(fb.storage.elkorImportJournal, undefined);
  assert.equal(writes(fb).length, 0);
});

test("review diagnostics contain only safe route durations and request-specific progress", async () => {
  const fb = await loadBackground();
  const result = await review(fb, 1, "review-progress-test");
  assertSafeDiagnostic(result.diagnostic, fb.requests);
  const progress = fb.sentMessages.filter(message => message.action === "importProgress");
  assert.ok(progress.length >= 2);
  assert.ok(progress.every(message => message.requestId === "review-progress-test" && typeof message.label === "string"));
  assert.ok(progress.every(message => Object.keys(message).sort().join(",") === "action,label,requestId"));
});

test("failed review diagnostics retain timing outcomes without including the server error body", async () => {
  const secretBody = "PRIVATE_CUSTOMER_BODY_IN_SERVER_ERROR";
  const fb = await loadBackground({ routes: { "mail.message/search_read": () => { throw new Error(secretBody); } } });
  const result = await fb.handle({ action: "prepareImport", messageId: 1, checkStatus:true, requestId: "failed-review-progress" });
  assert.equal(result.ok, false);
  assertSafeDiagnostic(result.diagnostic, fb.requests);
  assert.ok(result.diagnostic.requestTimings.some(timing => timing.route === "mail.message/search_read" && !timing.ok));
  assert.ok(!JSON.stringify(result.diagnostic).includes(secretBody));
  assert.ok(fb.sentMessages.every(message => message.requestId === "failed-review-progress"));
  assert.equal(writes(fb).length, 0);
});

test("a complete controller import retains global checks and verifies the returned message directly", async () => {
  const fb = await loadBackground();
  let lead;
  let message;
  fb.handlers["crm.lead/search_read"] = () => [];
  fb.handlers["res.partner/search_read"] = () => [];
  fb.handlers["crm.lead/create"] = body => { lead = { ...structuredClone(body.vals_list[0]), id: 41, active: true }; return [41]; };
  fb.handlers["crm.lead/read"] = () => [lead];
  fb.handlers["crm.lead/message_post"] = body => {
    message = { ...structuredClone(body), id: 301, model: "crm.lead", res_id: body.ids[0] };
    return [301];
  };
  fb.handlers["mail.message/read"] = body => {
    assert.deepEqual(body.ids, [301]);
    return [message];
  };
  fb.handlers["mail.message/search_read"] = () => {
    assert.equal(message, undefined, "a successful message_post response must be confirmed directly instead of searched globally");
    return [];
  };
  const prepared = await review(fb, 1, "complete-review-progress");
  assert.deepEqual(prepared.attachments, [], "do not add an automatic original-email.eml file");
  const beforeCommit = fb.requests.length;
  const beforeProgress = fb.sentMessages.length;
  const result = await fb.handle({ action: "importOpportunity", token: prepared.token, title: "Power meter enquiry", requestId: "complete-commit-progress" });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.status, "complete");
  assert.equal(lead.user_id, CONFIG.connectionUid);
  const lookups = fb.requests.filter(request => request.route === "mail.message/search_read");
  assert.equal(lookups.length, 1, "normal review does not search; commit checks once");
  for (const lookup of lookups) assert.deepEqual(lookup.body.domain, [["message_id", "in", ["<request-1@example.invalid>"]]], "duplicate scope must remain global");
  assert.equal(fb.requests.filter(request => request.route === "crm.lead/create").length, 1);
  assert.equal(fb.requests.filter(request => request.route === "crm.lead/message_post").length, 1);
  assert.equal(fb.requests.filter(request => request.route === "mail.message/read").length, 1);
  assert.ok(!fb.requests.some(request => request.route.startsWith("ir.attachment/")), "a body-only email must not use any attachment endpoint");
  assert.deepEqual(message.attachment_ids, []);
  const plan = Object.values(fb.storage.elkorImportJournal)[0];
  assert.equal(plan.complete, true);
  assert.equal(plan.odooMessageId, 301);
  assertSafeDiagnostic(result.diagnostic, fb.requests.slice(beforeCommit));
  const commitProgress = fb.sentMessages.slice(beforeProgress);
  assert.ok(commitProgress.length >= 4);
  assert.ok(commitProgress.every(message => message.action === "importProgress" && message.requestId === "complete-commit-progress" && typeof message.label === "string"));
});

test("ordinary review never scans global mail history; explicit status check does", async () => {
 const fb=await loadBackground(); await review(fb);
 assert.equal(fb.requests.filter(r=>r.route==="mail.message/search_read").length,0);
 const result=await fb.handle({action:"prepareImport",messageId:1,checkStatus:true});
 assert.equal(result.ok,true,result.error);
 assert.equal(fb.requests.filter(r=>r.route==="mail.message/search_read").length,1);
});

test("existing-record URL preview is read-only and commits exactly to the checked sales order",async()=>{
 let posted;
 const order={id:703,name:'S00703',partner_id:[9,'Example customer'],state:'draft'};
 const fb=await loadBackground({routes:{
  'ir.actions.act_window/search_read':()=>[{id:7,type:'ir.actions.act_window',res_model:'sale.order'}],
  'sale.order/read':()=>[order],
  'sale.order/message_post':body=>{posted={...body,id:301,model:'sale.order',res_id:703};return [301];},
  'mail.message/read':()=>posted?[posted]:[],
 }});
 const prepared=await fb.handle({action:'prepareImport',messageId:1,mode:'existing'});
 assert.equal(prepared.ok,true,prepared.error);
 assert.equal(fb.requests.some(r=>r.route==='crm.team/read'||r.route==='crm.stage/read'||r.route==='mail.message/search_read'),false);
 let result=await fb.handle({action:'importOpportunity',token:prepared.token,title:'Subject'});
 assert.equal(result.ok,false);assert.equal(writes(fb).length,0);
 const url=CONFIG.url+'/odoo/sales/703';
 const checked=await fb.handle({action:'checkRecordTarget',token:prepared.token,url});
 assert.equal(checked.ok,true,checked.error);assert.equal(checked.target.name,'S00703');assert.equal(checked.target.customer,'Example customer');
 assert.equal(writes(fb).length,0);
 result=await fb.handle({action:'importOpportunity',token:prepared.token,targetUrl:CONFIG.url+'/odoo/sales/704'});
 assert.equal(result.ok,false);assert.equal(writes(fb).length,0);
 result=await fb.handle({action:'importOpportunity',token:prepared.token,targetUrl:url});
 assert.equal(result.ok,true,result.error);assert.equal(result.status,'attached');assert.equal(result.resId,703);
 assert.deepEqual(writes(fb).map(r=>r.route),['sale.order/message_post']);
 assert.equal(fb.requests.filter(r=>r.route==='mail.message/search_read').length,0);
 assert.equal(posted.context.mark_so_as_sent,false);assert.equal(order.state,'draft');
 // Reuse the same email review for a second quotation, rather than an expired token.
 const first=posted;order.id=704;order.name='S00704';
 fb.handlers['sale.order/message_post']=body=>{posted={...body,id:302,model:'sale.order',res_id:704};return [302];};
 fb.handlers['mail.message/read']=body=>body.ids[0]===301?[first]:[posted];
 const secondUrl=CONFIG.url+'/odoo/sales/704';
 assert.equal((await fb.handle({action:'checkRecordTarget',token:prepared.token,url:secondUrl})).ok,true);
 result=await fb.handle({action:'importOpportunity',token:prepared.token,targetUrl:secondUrl});
 assert.equal(result.ok,true,result.error);assert.equal(result.resId,704);assert.equal(result.target.name,'S00704');
 assert.equal(result.url,CONFIG.url+'/odoo/sale.order/704');
 assert.deepEqual(writes(fb).map(r=>r.route),['sale.order/message_post','sale.order/message_post']);
 assert.equal(fb.requests.some(r=>r.route==='mail.message/search_read'||r.route==='crm.lead/create'),false);
});
test("a pasted URL from another server never directs requests or writes to it",async()=>{
 const fb=await loadBackground();
 const prepared=await fb.handle({action:'prepareImport',messageId:1,mode:'existing'});
 const result=await fb.handle({action:'checkRecordTarget',token:prepared.token,url:'https://other.odoo.com/odoo/sales/703'});
 assert.equal(result.ok,false);assert.match(result.error,/configured Odoo address or one of its saved aliases/);assert.equal(writes(fb).length,0);
 assert.ok(fb.requests.every(r=>r.url.startsWith(CONFIG.url+'/json/2/')));
});

test("a second Odoo alias URL previews its record through the primary server", async () => {
  const urlAlias = "https://hub.example.invalid, https://portal.example.invalid";
  const fb = await loadBackground({ storage: { ...CONFIG, urlAlias }, routes: {
    "sale.order/read": body => {
      assert.deepEqual(body.ids, [703]);
      return [{ id: 703, name: "S00703", partner_id: [9, "Example customer"], state: "draft" }];
    },
  } });
  const prepared = await fb.handle({ action: "prepareImport", messageId: 1, mode: "existing" });
  assert.equal(prepared.ok, true, prepared.error);
  const result = await fb.handle({ action: "checkRecordTarget", token: prepared.token, url: "https://portal.example.invalid/odoo/sale.order/703" });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.target.name, "S00703");
  assert.equal(result.target.url, `${CONFIG.url}/odoo/sale.order/703`);
  assert.ok(fb.requests.some(request => request.route === "sale.order/read"));
  assert.ok(fb.requests.every(request => request.url.startsWith(`${CONFIG.url}/json/2/`)));
  assert.ok(fb.permissions.every(request => JSON.stringify(request) === JSON.stringify({ origins: [`${CONFIG.url}/*`] })));
  assert.equal(writes(fb).length, 0);
});

test("removing or changing an Odoo alias list invalidates an existing record review", async () => {
  const originalAlias = "https://hub.example.invalid, https://portal.example.invalid";
  for (const urlAlias of ["", "https://hub.example.invalid", "https://hub.example.invalid, https://other-hub.example.invalid"]) {
    const fb = await loadBackground({ storage: { ...CONFIG, urlAlias: originalAlias }, routes: {
      "sale.order/read": () => [{ id: 703, name: "S00703", partner_id: false, state: "draft" }],
    } });
    const prepared = await fb.handle({ action: "prepareImport", messageId: 1, mode: "existing" });
    assert.equal(prepared.ok, true, prepared.error);
    const targetUrl = "https://portal.example.invalid/odoo/sale.order/703";
    const checked = await fb.handle({ action: "checkRecordTarget", token: prepared.token, url: targetUrl });
    assert.equal(checked.ok, true, checked.error);
    const requestCount = fb.requests.length;
    await fb.browser.storage.local.set({ urlAlias });
    const commit = await fb.handle({ action: "importOpportunity", token: prepared.token, targetUrl });
    assert.equal(commit.ok, false);
    assert.match(commit.error, /settings changed after this review/);
    const recheck = await fb.handle({ action: "checkRecordTarget", token: prepared.token, url: targetUrl });
    assert.equal(recheck.ok, false);
    assert.match(recheck.error, /connection settings changed/);
    assert.equal(fb.requests.length, requestCount);
    assert.equal(writes(fb).length, 0);
  }
});

test("a custom chatter record resolves its action and posts to the checked model without creating CRM",async()=>{
 let message;let metadataReads=0;let fieldReads=0;
 const fb=await loadBackground({routes:{
  'ir.actions.act_window/search_read':()=>[{id:17,type:'ir.actions.act_window',res_model:'x_service_case'}],
  'ir.model/search_read':()=>{metadataReads++;return [{id:27,model:'x_service_case',name:'Service case',is_mail_thread:true,transient:false}];},
  'x_service_case/fields_get':()=>{fieldReads++;return {display_name:{type:'char'}};},
  'x_service_case/search_read':body=>{assert.deepEqual(body.domain,[['id','=',187]]);return [{id:187,display_name:'CASE187'}];},
  'x_service_case/message_post':body=>{message={...body,id:401,model:'x_service_case',res_id:187};return [401];},
  'mail.message/read':()=>[message],
 }});
 const review=await fb.handle({action:'prepareImport',messageId:1,mode:'existing'});
 const url=CONFIG.url+'/odoo/service-cases/187';
 const checked=await fb.handle({action:'checkRecordTarget',token:review.token,url});
 assert.equal(checked.ok,true,checked.error);assert.equal(checked.target.name,'CASE187');
 const result=await fb.handle({action:'importOpportunity',token:review.token,targetUrl:url});
 assert.equal(result.ok,true,result.error);assert.equal(result.model,'x_service_case');assert.equal(result.resId,187);
 assert.equal(result.url,CONFIG.url+'/odoo/x_service_case/187');
 assert.deepEqual(writes(fb).map(r=>r.route),['x_service_case/message_post']);
 assert.equal(message.context.mark_rfq_as_sent,false);assert.equal(message.notify_skip_followers,true);
 assert.equal(fb.requests.some(r=>r.route==='mail.message/search_read'),false);
 assert.equal(metadataReads,2);assert.equal(fieldReads,2,'schema is read once per review/commit operation, not on the final record check');
});

test("invalid attachment selections are rejected before remote writes", async () => {
  const fb = await loadBackground();
  const prepared = await fb.handle({action:"prepareImport",messageId:123});
  assert.equal(prepared.ok, true);
  for (const selectedAttachments of [[0], [-1], ["0"], "all"]) {
    const result = await fb.handle({action:"importOpportunity",token:prepared.token,title:"Power meter enquiry",selectedAttachments});
    assert.equal(result.ok, false);
    assert.match(result.error, /Invalid attachment selection/);
  }
});

test("the controller passes only selected file bytes to the importer", async () => {
  for (const selectedAttachments of [[1], []]) {
    const fb = await loadBackground();
    fb.browser.messages.listAttachments = async () => [0,1].map(i => ({name:`file-${i}.txt`,partName:`1.${i+2}`,contentType:"text/plain"}));
    fb.browser.messages.getAttachmentFile = async (_, part) => new File([part], "file.txt");
    fb.handlers["crm.lead/search_read"] = () => [];
    fb.handlers["res.partner/search_read"] = () => [];
    fb.handlers["crm.lead/create"] = () => [41];
    fb.handlers["crm.lead/read"] = () => [{id:41,active:true,name:"Power meter enquiry",type:"opportunity",user_id:[2,"Paul"],team_id:[3,"Sales"],stage_id:[7,"New"]}];
    fb.handlers["ir.attachment/create"] = body => {
      assert.deepEqual(body.vals_list.map(file => file.name), ["file-1.txt"]);
      throw new Error("Stop after inspecting upload");
    };
    fb.handlers["crm.lead/message_post"] = body => {
      assert.deepEqual(body.attachment_ids, []);
      throw new Error("Stop after inspecting body-only post");
    };
    const prepared = await review(fb);
    const outcome = await fb.handle({action:"importOpportunity",token:prepared.token,title:"Power meter enquiry",selectedAttachments});
    assert.match(outcome.error || "", /Stop after inspecting/);
    const uploads = fb.requests.filter(r => r.route === "ir.attachment/create");
    const posts = fb.requests.filter(r => r.route === "crm.lead/message_post");
    assert.equal(uploads.length, selectedAttachments.length ? 1 : 0);
    assert.equal(posts.length, selectedAttachments.length ? 0 : 1);
  }
});

test("reopening an unfinished attachment import restores the exact choices and blocks changes",async () => {
  const fb=await loadBackground();
  fb.browser.messages.listAttachments=async()=>[0,1].map(i=>({name:`file-${i}.txt`,partName:`1.${i+2}`,contentType:"text/plain"}));
  fb.browser.messages.getAttachmentFile=async(_,part)=>new File([part],"file.txt");
  fb.handlers["crm.lead/search_read"]=()=>[];
  fb.handlers["res.partner/search_read"]=()=>[];
  fb.handlers["crm.lead/create"]=()=>[41];
  fb.handlers["crm.lead/read"]=()=>[{id:41,active:true,name:"Quote",type:"opportunity",user_id:[2,"Paul"],team_id:[3,"Sales"],stage_id:[7,"New"]}];
  fb.handlers["ir.attachment/create"]=()=>{throw new Error("Upload outcome uncertain");};
  let prepared=await review(fb);
  let saved=await fb.handle({action:"saveAttachmentSelection",token:prepared.token,selectedAttachments:[1],checkedAttachments:[1],removeAttachments:false});
  assert.equal(saved.ok,true);assert.equal(saved.selectionLocked,false);
  const failed=await fb.handle({action:"importOpportunity",token:prepared.token,title:"Quote",selectedAttachments:[1]});
  assert.equal(failed.ok,false);assert.equal(failed.selectionLocked,true);assert.deepEqual(failed.selectedAttachments,[1]);
  prepared=await review(fb);assert.equal(prepared.selectionLocked,true);assert.equal(prepared.selectionMode,"new");assert.deepEqual(prepared.selectedAttachments,[1]);
  const before=writes(fb).length;
  saved=await fb.handle({action:"saveAttachmentSelection",token:prepared.token,selectedAttachments:[0],checkedAttachments:[0]});
  assert.equal(saved.ok,false);assert.match(saved.error,/locked/);
  const changed=await fb.handle({action:"importOpportunity",token:prepared.token,title:"Quote",selectedAttachments:[0]});
  assert.equal(changed.ok,false);assert.equal(writes(fb).length,before);
  fb.browser.messages.getAttachmentFile=async()=>new File(["changed bytes"],"file.txt");
  const mismatch=await fb.handle({action:"prepareImport",messageId:1});
  assert.equal(mismatch.ok,false);assert.match(mismatch.error,/content changed/);
});

test("successful new imports retain a local-history token while blocking a second commit",async () => {
  const fb=await loadBackground();let lead,message;
  fb.handlers["crm.lead/search_read"]=()=>[];fb.handlers["res.partner/search_read"]=()=>[];
  fb.handlers["crm.lead/create"]=body=>{lead={...body.vals_list[0],id:41,active:true};return [41];};
  fb.handlers["crm.lead/read"]=()=>[lead];
  fb.handlers["crm.lead/message_post"]=body=>{message={...body,id:301,model:"crm.lead",res_id:41};return [301];};
  fb.handlers["mail.message/read"]=()=>[message];
  const prepared=await review(fb);
  const done=await fb.handle({action:"importOpportunity",token:prepared.token,title:"Quote"});
  assert.equal(done.ok,true,done.error);assert.equal(done.history[0].outcome,"Imported");
  assert.equal(done.recentTargets[0].url,CONFIG.url+"/odoo/crm.lead/41");
  const before=fb.requests.length;
  const repeated=await fb.handle({action:"importOpportunity",token:prepared.token,title:"Quote"});
  assert.equal(repeated.ok,false);assert.equal(fb.requests.length,before);
  const cleared=await fb.handle({action:"clearImportHistory",token:prepared.token});
  assert.equal(cleared.ok,true);assert.deepEqual(cleared.history,[]);assert.equal(cleared.recentTargets.length,1);
});

test("saved reader links migrate completed journals and open only the currently selected email", async () => {
  const scope=JSON.stringify([CONFIG.url,CONFIG.db,CONFIG.connectionUid]);
  const journal={
    [JSON.stringify([scope,"request-1@example.invalid"])]:{complete:true,leadId:41},
    [JSON.stringify([scope,"request-1@example.invalid","sale.order",703])]:{complete:true,kind:"existing",targetModel:"sale.order",leadId:703},
    [JSON.stringify([scope,"request-1@example.invalid","sale.order",704])]:{complete:false,kind:"existing",targetModel:"sale.order",leadId:704},
  };
  const fb=await loadBackground({reader:true,storage:{...CONFIG,elkorImportJournal:journal}});
  fb.displayed.set(7,await fb.browser.messages.get(1));
  let result=await fb.handle({action:"getMessageLinks",tabId:7});
  assert.equal(result.ok,true,result.error);
  assert.equal(result.messageId,1);
  assert.deepEqual(result.links.map(link=>[link.model,link.id]),[["crm.lead",41],["sale.order",703]]);
  assert.equal(fb.requests.length,0,"reader links must never query Odoo");
  assert.equal((await fb.handle({action:"openMessageLink",tabId:7,messageId:1,model:"sale.order",id:703,url:"https://attacker.invalid"})).ok,true);
  assert.deepEqual(fb.openedRecords,[CONFIG.url+"/odoo/sale.order/703"]);
  assert.equal((await fb.handle({action:"openMessageLink",tabId:7,messageId:1,model:"sale.order",id:704})).ok,false);
  fb.displayed.set(7,await fb.browser.messages.get(2));
  result=await fb.handle({action:"openMessageLink",tabId:7,messageId:1,model:"sale.order",id:703});
  assert.equal(result.ok,false);
  assert.match(result.error,/email changed/);
  assert.equal(fb.openedRecords.length,1);
  assert.equal(fb.requests.length,0);
});

test("the reader button opens one saved record directly and offers a picker for several",async () => {
  const scope=JSON.stringify([CONFIG.url,CONFIG.db,CONFIG.connectionUid]);
  const fb=await loadBackground({reader:true,storage:{...CONFIG,elkorImportJournal:{
    [JSON.stringify([scope,"request-1@example.invalid"])]:{complete:true,leadId:41},
  }}});
  fb.displayed.set(7,await fb.browser.messages.get(1));
  await fb.browser.messageDisplayAction.onClicked.fire({id:7});
  assert.deepEqual(fb.openedRecords,[CONFIG.url+"/odoo/crm.lead/41"]);
  await fb.browser.storage.local.set({odooifyMessageLinks:{[JSON.stringify([scope,"request-1@example.invalid"])]:[{model:"sale.order",id:703,kind:"Quotation",name:"S00703"}]}});
  await fb.browser.messageDisplayAction.onClicked.fire({id:7});
  assert.match(fb.opened.at(-1).url,/messageLinks\.html\?tab=7$/);
  assert.equal(fb.openedRecords.length,1);
  assert.equal(fb.requests.length,0);
});

test("success saves a durable link and tags the email; a tagging error never repeats the Odoo write",async () => {
  const fb=await loadBackground({reader:true,routes:{"mail.message/search_read":()=>[{id:90,message_id:"<request-1@example.invalid>",model:"sale.order",res_id:703}]}});
  const prepared=await review(fb);
  const result=await fb.handle({action:"importOpportunity",token:prepared.token,title:"Enquiry"});
  assert.equal(result.ok,true,result.error);
  assert.deepEqual(fb.tagUpdates,[{id:1,properties:{tags:["odooify-pushed"]}}]);
  assert.ok(Object.values(fb.storage.odooifyMessageLinks).flat().some(link=>link.model==="sale.order"&&link.id===703));
  assert.equal(writes(fb).length,0);
  const next=await review(fb,2);
  fb.handlers["mail.message/search_read"]=()=>[{id:91,message_id:"<request-2@example.invalid>",model:"sale.order",res_id:704}];
  fb.browser.messages.update=async()=>{throw new Error("Mailbox tag update denied");};
  const failedTag=await fb.handle({action:"importOpportunity",token:next.token,title:"Enquiry"});
  assert.equal(failedTag.ok,true,failedTag.error);
  assert.match(failedTag.reviewWarning,/import succeeded.*could not apply/);
  assert.equal(writes(fb).length,0);
  assert.ok(Object.values(fb.storage.odooifyMessageLinks).flat().some(link=>link.id===704));
});

test("failed imports are never marked as pushed or saved as successful links",async () => {
  const fb=await loadBackground({reader:true,routes:{"mail.message/search_read":()=>{throw new Error("Lookup unavailable");}}});
  const prepared=await review(fb);
  const result=await fb.handle({action:"importOpportunity",token:prepared.token,title:"Enquiry"});
  assert.equal(result.ok,false);
  assert.equal(fb.tagUpdates.length,0);
  assert.equal(fb.storage.odooifyMessageLinks,undefined);
});

test("saved record links are isolated when the configured Odoo account changes",async () => {
  const scope=JSON.stringify([CONFIG.url,CONFIG.db,CONFIG.connectionUid]);
  const fb=await loadBackground({reader:true,storage:{...CONFIG,elkorImportJournal:{
    [JSON.stringify([scope,"request-1@example.invalid"])]:{complete:true,leadId:41},
  }}});
  fb.displayed.set(7,await fb.browser.messages.get(1));
  await fb.browser.storage.local.set({connectionUid:99});
  const result=await fb.handle({action:"getMessageLinks",tabId:7});
  assert.equal(result.ok,true,result.error);
  assert.deepEqual(result.links,[]);
  assert.equal((await fb.handle({action:"openMessageLink",tabId:7,messageId:1,model:"crm.lead",id:41})).ok,false);
  assert.equal(fb.openedRecords.length,0);
  assert.equal(fb.requests.length,0);
});

test("record searches are read-only and cannot authorize or redirect an email attachment", async () => {
  const fb = await loadBackground({routes:{
    "ir.model/search_read": () => [{model:"sale.order",name:"Sales order",is_mail_thread:true,transient:false}],
    "sale.order/search_read": () => [{id:704,display_name:"S00704"}],
    "sale.order/read": () => [{id:703,name:"S00703",partner_id:[9,"Customer"],state:"draft"}],
  }});
  const prepared = await fb.handle({action:"prepareImport",messageId:1,mode:"existing"});
  assert.equal(prepared.ok,true,prepared.error);
  const types = await fb.handle({action:"getRecordSearchTypes",token:prepared.token});
  assert.equal(types.ok,true,types.error);assert.equal(types.types[0].model,"sale.order");
  const found = await fb.handle({action:"searchRecordTargets",token:prepared.token,query:"S007",model:""});
  assert.equal(found.ok,true,found.error);assert.equal(found.results[0].id,704);
  let result = await fb.handle({action:"importOpportunity",token:prepared.token,targetUrl:found.results[0].url});
  assert.equal(result.ok,false);assert.match(result.error,/Check the pasted record URL/);
  assert.equal((await fb.handle({action:"checkRecordTarget",token:prepared.token,url:CONFIG.url+"/odoo/sale.order/703"})).ok,true);
  assert.equal((await fb.handle({action:"searchRecordTargets",token:prepared.token,query:"S007",model:"sale.order"})).ok,true);
  result = await fb.handle({action:"importOpportunity",token:prepared.token,targetUrl:found.results[0].url});
  assert.equal(result.ok,false);assert.match(result.error,/Check the pasted record URL/);
  assert.equal(writes(fb).length,0);
  assert.equal(fb.requests.filter(request=>request.route === "ir.model/search_read").length,1,"catalog is reused only inside this review");
  assert.equal(fb.requests.filter(request=>request.route === "mail.message/search_read").length,0);
});

test("search rejects stale, wrong-mode, expired or changed-account reviews before searching records", async () => {
  const fb = await loadBackground();
  const fresh = await review(fb);
  const existing = await fb.handle({action:"prepareImport",messageId:1,mode:"existing"});
  let baseline = fb.requests.length;
  for (const message of [
    {action:"getRecordSearchTypes",token:"missing"},
    {action:"getRecordSearchTypes",token:fresh.token},
    {action:"searchRecordTargets",token:existing.token,query:"x"},
  ]) assert.equal((await fb.handle(message)).ok,false);
  assert.equal(fb.requests.length,baseline);
  await fb.browser.storage.local.set({apikey:"changed-test-key"});
  assert.equal((await fb.handle({action:"getRecordSearchTypes",token:existing.token})).ok,false);
  assert.equal(fb.requests.length,baseline);
  await fb.browser.storage.local.set({apikey:CONFIG.apikey});
  fb.server.uid=99;
  const changed=await fb.handle({action:"getRecordSearchTypes",token:existing.token});
  assert.equal(changed.ok,false);assert.match(changed.error,/user changed/);
  assert.equal(fb.requests.slice(baseline).every(request=>request.route === "res.users/context_get"),true);
  fb.server.uid=2;baseline=fb.requests.length;
  const now=Date.now();Date.now=()=>now+31*60*1000;
  const expired=await fb.handle({action:"getRecordSearchTypes",token:existing.token});
  assert.equal(expired.ok,false);assert.match(expired.error,/expired/);assert.equal(fb.requests.length,baseline);
  assert.equal(writes(fb).length,0);
});

test("an in-flight search cannot return records after its connection changes", async () => {
  const started=deferred(), response=deferred();
  const fb=await loadBackground({routes:{
    "ir.model/search_read":()=>[{model:"sale.order",name:"Sales order",is_mail_thread:true,transient:false}],
    "sale.order/search_read":()=>{started.resolve();return response.promise;},
  }});
  const prepared=await fb.handle({action:"prepareImport",messageId:1,mode:"existing"});
  const searching=fb.handle({action:"searchRecordTargets",token:prepared.token,query:"S007"});
  await bounded(started.promise,3000);
  await fb.browser.storage.local.set({db:"different-database"});
  response.resolve([{id:703,display_name:"S00703"}]);
  const result=await searching;
  assert.equal(result.ok,false);assert.match(result.error,/settings changed/);assert.equal(result.results,undefined);
  assert.equal(writes(fb).length,0);
});

test("a running import blocks new destination searches without additional requests", async () => {
  const started=deferred(), response=deferred();
  const fb=await loadBackground({routes:{"mail.message/search_read":()=>{started.resolve();return response.promise;}}});
  const existing=await fb.handle({action:"prepareImport",messageId:1,mode:"existing"});
  const prepared=await review(fb);
  const importing=fb.handle({action:"importOpportunity",token:prepared.token,title:"Enquiry"});
  await bounded(started.promise,3000);
  const before=fb.requests.length;
  const result=await fb.handle({action:"getRecordSearchTypes",token:existing.token});
  assert.equal(result.ok,false);assert.match(result.error,/current import to finish/);assert.equal(fb.requests.length,before);
  response.resolve([{id:90,message_id:"<request-1@example.invalid>",model:"sale.order",res_id:703}]);
  const imported=await importing;assert.equal(imported.ok,true,imported.error);assert.equal(writes(fb).length,0);
});
