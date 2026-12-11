// Elkor import integrity and reconciliation checks, 2026-12-04. GPL-2.0.
// Updated 2026-12-07 for fresh duplicate checks and direct post verification.
// These model JSON-2 responses and failures, not a live Odoo transaction.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createOpportunityImporter, digestHex, importReference } from "../lib/opportunityImport.js";
import { accountScope } from "../lib/crmConfig.js";

const cfg = { url: "https://test.odoo.com", db: "elkor-test", apikey: "local-test-key" };
const destination = { uid: 27, userName: "Paul", team: { id: 7, name: "Sales" }, stage: { id: 8, name: "New" } };
const binary = Uint8Array.from([0, 255, 13, 10, 128, 65, 0, 254]);
const specification = new TextEncoder().encode("%PDF-1.7\nPower monitor specification café\n%%EOF\n");
const attachment = (name, type, bytes, contentId = "") => ({ name, type, size: bytes.length, base64: Buffer.from(bytes).toString("base64"), contentId });
const email = {
  messageId: "request@example.com", subject: "An enquiry from a customer", from: "Buyer <buyer@example.com>",
  contactEmail: "buyer@example.com", contactName: "Buyer", to: "Paul <paul@example.com>", cc: "Other <other@example.com>",
  date: "2026-12-04 12:34:56", html: '<p>Request café</p><img src="cid:diagram%40example.com">',
  attachments: [attachment("diagram.png", "image/png", binary, "diagram@example.com"), attachment("spec.pdf", "application/pdf", specification)],
};

const clone = (value) => structuredClone(value);
const notFound = () => ({ status: "not_found", model: false, resId: false, odooMessageId: null });
const journalKey = (config = cfg, dest = destination) => JSON.stringify([accountScope(config, dest.uid), email.messageId]);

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

function memoryStorage(initial = {}) {
  const data = clone(initial);
  const writes = [];
  return {
    data, writes,
    async get(name) { return { [name]: clone(data[name]) }; },
    async set(value) { writes.push(clone(value)); Object.assign(data, clone(value)); },
  };
}

function harness({ initial = {}, lookupHook = null } = {}) {
  const storage = memoryStorage(initial);
  const calls = [];
  const lookups = [];
  const hooks = new Map();
  const databases = new Map();
  let nextLead = 41;
  let nextAttachment = 101;
  let nextMessage = 301;
  function database(config = cfg) {
    const key = JSON.stringify([new URL(config.url).origin, config.db || ""]);
    if (!databases.has(key)) databases.set(key, { leads: new Map(), attachments: new Map(), messages: new Map() });
    return databases.get(key);
  }
  async function normalCall(config, route, params) {
    const state = database(config);
    if (route === "crm.lead/search_read") {
      const reference = params.domain.find((term) => term[0] === "description")[2];
      return [...state.leads.values()].filter((lead) => lead.description.includes(reference)).slice(0, params.limit).map(clone);
    }
    if (route === "res.partner/search_read") return [{ id: 6 }];
    if (route === "crm.lead/create") {
      return params.vals_list.map((values) => {
        const id = nextLead++;
        state.leads.set(id, { ...clone(values), id, active: true });
        return id;
      });
    }
    if (route === "crm.lead/read") {
      // Faithfully model the ORM's virtual-id behavior, including deleted rows.
      if (params.fields.length === 1 && params.fields[0] === "id") return params.ids.map(id => ({id}));
      return params.ids.map((id) => state.leads.get(id)).filter(Boolean).map(clone);
    }
    if (route === "ir.attachment/search_read") {
      const leadId = params.domain.find((term) => term[0] === "res_id")[2];
      const reference = params.domain.find((term) => term[0] === "description")[2];
      return [...state.attachments.values()].filter((file) => file.res_id === leadId && file.description.includes(reference)).slice(0, params.limit).map(clone);
    }
    if (route === "ir.attachment/create") {
      const ids = [];
      for (const values of params.vals_list) {
        const bytes = Buffer.from(values.raw, "base64");
        const id = nextAttachment++;
        state.attachments.set(id, { ...clone(values), id, file_size: bytes.length, checksum: await digestHex("SHA-1", bytes) });
        ids.push(id);
      }
      return ids;
    }
    if (route === "ir.attachment/generate_access_token") return params.ids.map((id) => "test-token-" + id);
    if (route === "crm.lead/message_post") {
      const id = nextMessage++;
      state.messages.set(params.message_id.replace(/^<|>$/g, ""), { ...clone(params), id, model: "crm.lead", res_id: params.ids[0] });
      return [id];
    }
    if (route === "mail.message/read") return [...state.messages.values()].filter((message) => params.ids.includes(message.id)).map(clone);
    throw new Error("Unexpected mocked API route " + route);
  }
  const call = async (config, route, params) => {
    calls.push({ config: clone(config), route, params: clone(params) });
    const next = () => normalCall(config, route, params);
    return hooks.has(route) ? hooks.get(route)(params, next, database(config), config) : next();
  };
  const lookup = async (config, messageId) => {
    lookups.push({ config: clone(config), messageId });
    if (lookupHook) return lookupHook(config, messageId, database(config), lookups.length);
    const message = database(config).messages.get(messageId);
    return message ? { status: "found", model: message.model, resId: message.res_id, odooMessageId: message.id } : notFound();
  };
  const importer = createOpportunityImporter({ storage, call, lookup });
  return {
    storage, calls, lookups, hooks, database, importer,
    run: (options = {}, config = cfg, dest = destination, message = email) => importer.run(config, dest, message, options),
    routeCalls: (route) => calls.filter((item) => item.route === route),
    journal: (config = cfg, dest = destination) => storage.data.elkorImportJournal?.[journalKey(config, dest)],
  };
}

function oneTimeout(h, route, { commit = false, afterCommit = null } = {}) {
  h.hooks.set(route, async (params, next, state) => {
    h.hooks.delete(route);
    if (commit) await next();
    if (afterCommit) afterCommit(state);
    throw new Error("Request timed out");
  });
}

test("creates an opportunity owned by the importing user and reads back the selected destination", async () => {
  const h = harness();
  const progress = [];
  const result = await h.run({ title: "Power monitor enquiry", onProgress: (text) => progress.push(text) });
  assert.equal(result.status, "complete");
  assert.equal(result.resId, 41);
  assert.equal(result.url, cfg.url + "/odoo/crm.lead/41");
  const create = h.routeCalls("crm.lead/create")[0].params;
  assert.equal(create.vals_list.length, 1);
  assert.equal(create.vals_list[0].name, "Power monitor enquiry");
  assert.equal(create.vals_list[0].type, "opportunity");
  assert.equal(create.vals_list[0].user_id, destination.uid);
  assert.equal(create.vals_list[0].team_id, destination.team.id);
  assert.equal(create.vals_list[0].stage_id, destination.stage.id);
  assert.equal(create.vals_list[0].partner_id, 6);
  assert.equal(create.vals_list[0].email_from, email.contactEmail);
  assert.equal(create.vals_list[0].contact_name, email.contactName);
  assert.ok(create.vals_list[0].description.includes(await importReference(email.messageId)));
  assert.equal(h.routeCalls("crm.lead/read").length, 2);
  assert.ok(h.calls.findIndex((item) => item.route === "crm.lead/read") < h.calls.findIndex((item) => item.route === "ir.attachment/create"));
  const postIndex = h.calls.findIndex((item) => item.route === "crm.lead/message_post");
  assert.ok(h.calls.findLastIndex((item) => item.route === "crm.lead/read") > postIndex);
  assert.ok(h.calls.findIndex((item) => item.route === "mail.message/read") > postIndex);
  assert.ok(progress.length >= 3);
  assert.equal(h.journal().complete, true);
  assert.equal(h.journal().odooMessageId, 301);
});

test("a successful post is confirmed by its returned message ID without another global search", async () => {
  const h = harness({ lookupHook: (config, messageId, state) => {
    assert.equal(state.messages.size, 0, "global lookup must not be used after a successful message_post response");
    return notFound();
  } });
  h.hooks.set("mail.message/read", async (params, next) => {
    assert.deepEqual(params.ids, [301]);
    assert.equal(h.journal().odooMessageId, 301, "the returned message ID must survive a verification failure or restart");
    return next();
  });
  assert.equal((await h.run()).status, "complete");
  assert.equal(h.lookups.length, 1, "one fresh global duplicate check per import");
  assert.equal(h.routeCalls("mail.message/read").length, 1);
});

test("an initial global duplicate lookup finishes before any opportunity creation", async () => {
  const entered = deferred();
  const release = deferred();
  const h = harness({ lookupHook: async () => { entered.resolve(); await release.promise; return notFound(); } });
  const running = h.run();
  await entered.promise;
  try {
    assert.equal(h.routeCalls("crm.lead/create").length, 0);
    assert.equal(h.routeCalls("ir.attachment/create").length, 0);
    assert.equal(h.storage.writes.length, 0);
  } finally { release.resolve(); }
  assert.equal((await running).status, "complete");
});

test("a stale review-time absence cannot bypass the service's fresh global duplicate check", async () => {
  const duplicate = harness({ lookupHook: () => ({ status: "found", model: "sale.order", resId: 83, odooMessageId: 402 }) });
  const result = await duplicate.run({ initialLookup: notFound() });
  assert.equal(result.status, "existing");
  assert.equal(result.url, cfg.url + "/odoo/sale.order/83");
  assert.equal(duplicate.lookups.length, 1);
  assert.equal(duplicate.calls.length, 0);
  assert.equal(duplicate.storage.writes.length, 0);
});

test("a stale preflight result cannot conceal a failing fresh global duplicate check", async () => {
  const h = harness({ lookupHook: () => { throw new Error("Current global lookup failed"); } });
  await assert.rejects(h.run({ initialLookup: notFound() }), /Current global lookup failed/);
  assert.equal(h.lookups.length, 1);
  assert.equal(h.calls.length, 0);
  assert.equal(h.storage.writes.length, 0);
});

test("a failed attachment upload does not start the final duplicate check or post", async () => {
  const h = harness();
  h.hooks.set("ir.attachment/create", async (params, next) => {
    await next();
    throw new Error("Attachment upload response timed out");
  });
  await assert.rejects(h.run(), /Attachment upload response timed out/);
  assert.equal(h.database().attachments.size, email.attachments.length);
  assert.equal(h.lookups.length, 1, "do not take a new duplicate snapshot until attachments are known complete");
  assert.equal(h.routeCalls("crm.lead/message_post").length, 0);
});

test("the final opportunity and message confirmations run independently after posting", async () => {
  const leadStarted = deferred();
  const messageStarted = deferred();
  const release = deferred();
  const h = harness();
  let leadReads = 0;
  h.hooks.set("crm.lead/read", async (params, next) => {
    if (++leadReads === 2) { leadStarted.resolve(); await release.promise; }
    return next();
  });
  h.hooks.set("mail.message/read", async (params, next) => {
    messageStarted.resolve();
    await release.promise;
    return next();
  });
  const running = h.run();
  try { await bounded(Promise.all([leadStarted.promise, messageStarted.promise])); }
  finally { release.resolve(); }
  assert.equal((await running).status, "complete");
});

test("a malformed successful post result is uncertain and cannot be marked complete", async () => {
  for (const value of [[], [0], [301, 302], ["301"], true, null, {}]) {
    const h = harness();
    h.hooks.set("crm.lead/message_post", async (params, next) => { await next(); return value; });
    await assert.rejects(h.run(), /unexpected record identifiers|unexpected.*message|invalid.*message/i);
    assert.notEqual(h.journal().complete, true);
    assert.equal(h.journal().attemptedPost, true);
    assert.equal(h.routeCalls("crm.lead/message_post").length, 1);
    assert.equal(h.routeCalls("mail.message/read").length, 0);
    assert.equal(h.lookups.length, 1);
  }
});

test("a successful direct read with the wrong row ID cannot confirm the post", async () => {
  const h = harness();
  h.hooks.set("mail.message/read", async (params, next) => (await next()).map(row => ({ ...row, id: row.id + 1 })));
  await assert.rejects(h.run(), /posted email or its attachments could not be verified|invalid.*message/i);
  assert.notEqual(h.journal().complete, true);
  assert.equal(h.journal().odooMessageId, 301);
  assert.equal(h.routeCalls("crm.lead/message_post").length, 1);
});

test("a direct confirmation timeout keeps the posted ID available and never reposts on recovery", async () => {
  const h = harness();
  oneTimeout(h, "mail.message/read");
  await assert.rejects(h.run(), /timed out/);
  assert.equal(h.journal().odooMessageId, 301);
  assert.notEqual(h.journal().complete, true);
  assert.equal((await h.run()).status, "complete");
  assert.equal(h.routeCalls("crm.lead/message_post").length, 1);
  assert.equal(h.database().messages.size, 1);
});

test("preserves the actual binary and PDF attachments and suppresses follower notifications", async () => {
  const h = harness();
  await h.run();
  const created = h.routeCalls("ir.attachment/create")[0].params;
  assert.deepEqual(created.context, { image_no_postprocess: true });
  assert.equal(created.vals_list[0].raw, email.attachments[0].base64);
  assert.deepEqual(Buffer.from(created.vals_list[0].raw, "base64"), Buffer.from(binary));
  assert.equal(created.vals_list[1].name, "spec.pdf");
  assert.equal(created.vals_list[1].mimetype, "application/pdf");
  assert.deepEqual(Buffer.from(created.vals_list[1].raw, "base64"), Buffer.from(specification));
  assert.deepEqual(h.routeCalls("crm.lead/create")[0].params.context, {
    tracking_disable: true, mail_create_nosubscribe: true, mail_auto_subscribe_no_notify: true,
  });
  const posted = h.routeCalls("crm.lead/message_post")[0].params;
  assert.equal(posted.notify_skip_followers, true);
  assert.deepEqual(posted.partner_ids, []);
  assert.equal(posted.outgoing_email_to, false);
  assert.deepEqual(posted.context, { mail_post_autofollow: false, mail_post_autofollow_author_skip: true });
  assert.equal(posted.message_type, "email");
  assert.equal(posted.email_from, email.from);
  assert.equal(posted.date, email.date);
  assert.equal(posted.message_id, "<" + email.messageId + ">");
  assert.equal(posted.incoming_email_to, email.to);
  assert.equal(posted.incoming_email_cc, email.cc);
  assert.deepEqual(posted.attachment_ids, [101, 102]);
  assert.match(posted.body, /\/web\/image\/101\?access_token=test-token-101/);
  assert.ok(!posted.body.includes("cid:"));
  assert.ok(!h.calls.some((item) => item.route.includes("message_process")));
});

test("a body-only email posts its original author, date, and body without any attachment calls", async () => {
  const h = harness();
  const message = { ...clone(email), html: "<p>Request café</p>", attachments: [] };
  const result = await h.run({}, cfg, destination, message);
  assert.equal(result.status, "complete");
  assert.ok(!h.calls.some(item => item.route.startsWith("ir.attachment/")));
  const posted = h.routeCalls("crm.lead/message_post")[0].params;
  assert.deepEqual(posted.attachment_ids, []);
  assert.equal(posted.body, message.html);
  assert.equal(posted.email_from, message.from);
  assert.equal(posted.author_id, false);
  assert.equal(posted.date, message.date);
  assert.equal(posted.message_id, `<${message.messageId}>`);
  assert.deepEqual(h.journal().attachmentIds, []);
  assert.equal(h.database().attachments.size, 0);
  assert.equal(h.journal().complete, true);
});

test("repeating a body-only import verifies its existing email without posting or attaching again", async () => {
  const h = harness();
  const message = { ...clone(email), html: "<p>Request café</p>", attachments: [] };
  await h.run({}, cfg, destination, message);
  const repeated = await h.run({}, cfg, destination, message);
  assert.equal(repeated.status, "complete");
  assert.equal(repeated.resId, 41);
  assert.equal(h.routeCalls("crm.lead/create").length, 1);
  assert.equal(h.routeCalls("crm.lead/message_post").length, 1);
  assert.ok(!h.calls.some(item => item.route.startsWith("ir.attachment/")));
  assert.deepEqual(h.journal().attachmentIds, []);
});

test("uncertain body-only posts reconcile a committed email or block a blind retry", async () => {
  const message = { ...clone(email), html: "<p>Request café</p>", attachments: [] };
  for (const commit of [true, false]) {
    const h = harness();
    oneTimeout(h, "crm.lead/message_post", { commit });
    await assert.rejects(h.run({}, cfg, destination, message), /timed out/);
    assert.equal(h.journal().attemptedPost, true);
    if (commit) assert.equal((await h.run({}, cfg, destination, message)).status, "complete");
    else await assert.rejects(h.run({}, cfg, destination, message), /Posting the email may have completed/);
    assert.equal(h.routeCalls("crm.lead/create").length, 1);
    assert.equal(h.routeCalls("crm.lead/message_post").length, 1);
    assert.ok(!h.calls.some(item => item.route.startsWith("ir.attachment/")));
  }
});

test("a completed legacy import keeps and verifies its existing EML attachment", async () => {
  const reference = await importReference(email.messageId);
  const legacy = { reference, title: email.subject, complete: true, leadId: 73, attachmentIds: [901], odooMessageId: 601,
    destination: { uid: 27, teamId: 7, stageId: 8 } };
  const h = harness({ initial: { elkorImportJournal: { [journalKey()]: legacy } } });
  const originalFile = { id: 901, name: "original-email.eml", res_model: "crm.lead", res_id: 73, description: `${reference}; attachment 0`, raw: "bGVnYWN5IGVtYWls" };
  h.database().attachments.set(901, clone(originalFile));
  h.database().messages.set(email.messageId, { id: 601, model: "crm.lead", res_id: 73, message_id: `<${email.messageId}>`, message_type: "email", attachment_ids: [901] });
  const message = { ...clone(email), html: "<p>Request café</p>", attachments: [] };
  const result = await h.run({}, cfg, destination, message);
  assert.equal(result.status, "complete");
  assert.equal(result.resId, 73);
  assert.equal(h.routeCalls("mail.message/read").length, 1);
  assert.equal(h.routeCalls("crm.lead/message_post").length, 0);
  assert.ok(!h.calls.some(item => item.route.startsWith("ir.attachment/")));
  assert.deepEqual(h.database().attachments.get(901), originalFile);
  assert.deepEqual(h.journal().attachmentIds, [901]);
});

test("a pending legacy attachment set cannot be silently replaced by an empty set", async () => {
  const reference = await importReference(email.messageId);
  const legacy = { reference, title: email.subject, leadId: 73, attachmentIds: [901], attemptedAttachments: true,
    destination: { uid: 27, teamId: 7, stageId: 8 } };
  const h = harness({ initial: { elkorImportJournal: { [journalKey()]: legacy } } });
  h.database().leads.set(73, { id: 73, name: email.subject, type: "opportunity", user_id: 27, team_id: 7, stage_id: 8, active: true, description: reference });
  const originalFile = { id: 901, name: "original-email.eml", res_model: "crm.lead", res_id: 73, description: `${reference}; attachment 0`, raw: "bGVnYWN5IGVtYWls" };
  h.database().attachments.set(901, clone(originalFile));
  const message = { ...clone(email), html: "<p>Request café</p>", attachments: [] };
  await assert.rejects(h.run({}, cfg, destination, message), /attachment/i);
  assert.equal(h.routeCalls("crm.lead/message_post").length, 0);
  assert.equal(h.routeCalls("ir.attachment/create").length, 0);
  assert.deepEqual(h.database().attachments.get(901), originalFile);
  assert.notEqual(h.journal().complete, true);
});

test("an EML deliberately attached to the selected email remains a real attachment", async () => {
  const h = harness();
  const forwarded = new TextEncoder().encode("Message-ID: <forwarded@example.com>\r\n\r\nForwarded request\r\n");
  const message = { ...clone(email), html: "<p>See attached message.</p>", attachments: [attachment("forwarded-message.eml", "message/rfc822", forwarded)] };
  assert.equal((await h.run({}, cfg, destination, message)).status, "complete");
  const files = h.routeCalls("ir.attachment/create")[0].params.vals_list;
  assert.equal(files.length, 1);
  assert.equal(files[0].name, "forwarded-message.eml");
  assert.equal(files[0].mimetype, "message/rfc822");
  assert.deepEqual(Buffer.from(files[0].raw, "base64"), Buffer.from(forwarded));
  assert.deepEqual(h.routeCalls("crm.lead/message_post")[0].params.attachment_ids, [101]);
});

test("a fresh global duplicate links to its existing record and performs no writes", async () => {
  const h = harness({ lookupHook: () => ({ status: "found", model: "sale.order", resId: 82, odooMessageId: 401 }) });
  const result = await h.run();
  assert.equal(result.status, "existing");
  assert.equal(result.url, cfg.url + "/odoo/sale.order/82");
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.storage.writes, []);
});

test("an inconclusive initial duplicate lookup never starts a journal or any writes", async () => {
  for (const lookupHook of [() => { throw new Error("Access denied"); }, () => ({ status: "unknown" })]) {
    const h = harness({ lookupHook });
    await assert.rejects(h.run(), /Access denied|could not be determined/);
    assert.deepEqual(h.calls, []);
    assert.deepEqual(h.storage.writes, []);
  }
});

test("a failed read-only contact lookup remains retryable without marking create attempted", async () => {
  const h = harness();
  h.hooks.set("res.partner/search_read", () => { throw new Error("Contact lookup failed"); });
  await assert.rejects(h.run(), /Contact lookup failed/);
  assert.equal(h.routeCalls("crm.lead/create").length, 0);
  assert.notEqual(h.journal().attemptedCreate, true);
  h.hooks.delete("res.partner/search_read");
  assert.equal((await h.run()).status, "complete");
});

test("a create timeout reconciles a committed marker without creating a second opportunity", async () => {
  const h = harness();
  oneTimeout(h, "crm.lead/create", { commit: true });
  await assert.rejects(h.run(), /timed out/);
  assert.equal(h.journal().attemptedCreate, true);
  assert.equal(h.routeCalls("crm.lead/create").length, 1);
  assert.equal((await h.run()).status, "complete");
  assert.equal(h.routeCalls("crm.lead/create").length, 1);
  assert.equal(h.database().leads.size, 1);
});

test("absence after a create timeout blocks a blind second create", async () => {
  const h = harness();
  oneTimeout(h, "crm.lead/create");
  await assert.rejects(h.run(), /timed out/);
  await assert.rejects(h.run(), /second opportunity will not be created blindly/);
  assert.equal(h.routeCalls("crm.lead/create").length, 1);
  assert.equal(h.database().leads.size, 0);
  assert.equal(h.routeCalls("crm.lead/message_post").length, 0);
});

test("an attachment timeout reconciles the complete committed set without reuploading", async () => {
  const h = harness();
  oneTimeout(h, "ir.attachment/create", { commit: true });
  await assert.rejects(h.run(), /timed out/);
  assert.equal(h.journal().attemptedAttachments, true);
  assert.equal((await h.run()).status, "complete");
  assert.equal(h.routeCalls("ir.attachment/create").length, 1);
  assert.equal(h.database().attachments.size, email.attachments.length);
});

test("absence after an attachment timeout blocks a blind second upload", async () => {
  const h = harness();
  oneTimeout(h, "ir.attachment/create");
  await assert.rejects(h.run(), /timed out/);
  await assert.rejects(h.run(), /attachment upload outcome is still uncertain/);
  assert.equal(h.routeCalls("ir.attachment/create").length, 1);
  assert.equal(h.routeCalls("crm.lead/message_post").length, 0);
});

test("partial attachment sets remain an error and prevent posting the email", async () => {
  const h = harness();
  oneTimeout(h, "ir.attachment/create", { commit: true, afterCommit: (state) => state.attachments.delete(102) });
  await assert.rejects(h.run(), /timed out/);
  await assert.rejects(h.run(), /Only part of the attachment set/);
  assert.equal(h.routeCalls("ir.attachment/create").length, 1);
  assert.equal(h.routeCalls("crm.lead/message_post").length, 0);
});

test("a post timeout reconciles the found incoming email without posting twice", async () => {
  const h = harness();
  oneTimeout(h, "crm.lead/message_post", { commit: true });
  await assert.rejects(h.run(), /timed out/);
  assert.equal(h.journal().attemptedPost, true);
  assert.equal((await h.run()).status, "complete");
  assert.equal(h.routeCalls("crm.lead/message_post").length, 1);
  assert.equal(h.routeCalls("mail.message/read").length, 1);
  assert.equal(h.journal().complete, true);
});

test("absence after a post timeout blocks a blind second post", async () => {
  const h = harness();
  oneTimeout(h, "crm.lead/message_post");
  await assert.rejects(h.run(), /timed out/);
  await assert.rejects(h.run(), /Posting the email may have completed/);
  assert.equal(h.routeCalls("crm.lead/message_post").length, 1);
  assert.notEqual(h.journal().complete, true);
});

test("a wrong owner, team, stage, or type after create prevents attachment and email posting", async () => {
  for (const changes of [{ user_id: 88 }, { team_id: 99 }, { stage_id: 25 }, { type: "lead" }, { active: false }]) {
    const h = harness();
    h.hooks.set("crm.lead/read", async (params, next) => (await next()).map((row) => ({ ...row, ...changes })));
    await assert.rejects(h.run(), /changed the new opportunity/);
    assert.equal(h.routeCalls("ir.attachment/create").length, 0);
    assert.equal(h.routeCalls("crm.lead/message_post").length, 0);
  }
});

test("post-timeout reconciliation also checks the opportunity's current destination", async () => {
  const h = harness();
  oneTimeout(h, "crm.lead/message_post", { commit: true });
  await assert.rejects(h.run(), /timed out/);
  h.database().leads.get(41).user_id = 99;
  await assert.rejects(h.run(), /changed the new opportunity/);
  assert.notEqual(h.journal().complete, true);
  assert.equal(h.routeCalls("crm.lead/message_post").length, 1);
});

test("a completed import remains a duplicate after the opportunity advances to Replied", async () => {
  const h = harness();
  await h.run();
  h.database().leads.get(41).stage_id = [9, "Replied"];
  const result = await h.run();
  assert.equal(result.resId, 41);
  assert.equal(result.url, cfg.url + "/odoo/crm.lead/41");
  assert.equal(h.routeCalls("crm.lead/create").length, 1);
  assert.equal(h.routeCalls("crm.lead/message_post").length, 1);
});

test("a remote import marker resumes an existing opportunity without creating another", async () => {
  const h = harness();
  const reference = await importReference(email.messageId);
  h.database().leads.set(73, { id: 73, name: "Previously created", type: "opportunity", user_id: [27, "Paul"], team_id: [7, "Sales"], stage_id: [8, "New"], active: true, description: "<p>" + reference + "</p>" });
  const result = await h.run();
  assert.equal(result.resId, 73);
  assert.equal(h.routeCalls("crm.lead/create").length, 0);
  assert.equal(h.routeCalls("crm.lead/message_post")[0].params.ids[0], 73);
});

test("journal entries never carry across an account or host boundary", async () => {
  const priorPlan = {
    reference: await importReference(email.messageId), title: "Other user's import", complete: true,
    destination: { uid: 27, teamId: 7, stageId: 8 }, leadId: 999, attachmentIds: [998],
  };
  const h = harness({ initial: { elkorImportJournal: { [journalKey()]: priorPlan } } });
  const colleague = { ...clone(destination), uid: 28, userName: "Colleague" };
  assert.equal((await h.run({}, cfg, colleague)).status, "complete");
  const otherHost = { ...cfg, url: "https://other-test.odoo.com" };
  assert.equal((await h.run({}, otherHost, destination)).status, "complete");
  assert.deepEqual(h.storage.data.elkorImportJournal[journalKey()], priorPlan);
  assert.equal(Object.keys(h.storage.data.elkorImportJournal).length, 3);
  assert.deepEqual(h.routeCalls("crm.lead/create").map((item) => item.params.vals_list[0].user_id), [28, 27]);
});

test("checksum, name, or file-size mismatch prevents posting instead of accepting altered attachments", async () => {
  for (const changed of [{ checksum: "wrong" }, { name: "different-file.png" }, { file_size: 999 }]) {
    const h = harness();
    h.hooks.set("ir.attachment/create", async (params, next, state) => {
      const ids = await next();
      Object.assign(state.attachments.get(ids[0]), changed);
      return ids;
    });
    await assert.rejects(h.run(), /uploaded attachment differs from the original/);
    assert.equal(h.routeCalls("crm.lead/message_post").length, 0);
  }
});

test("a posted message missing an expected attachment cannot be marked complete", async () => {
  const h = harness();
  h.hooks.set("mail.message/read", async (params, next) => (await next()).map((row) => ({ ...row, attachment_ids: [101] })));
  await assert.rejects(h.run(), /posted email or its attachments could not be verified/);
  assert.notEqual(h.journal().complete, true);
});

test("two matching remote markers block an ambiguous recovery", async () => {
  const h = harness();
  const reference = await importReference(email.messageId);
  h.database().leads.set(73, { id: 73, description: reference });
  h.database().leads.set(74, { id: 74, description: reference });
  await assert.rejects(h.run(), /More than one opportunity/);
  assert.equal(h.routeCalls("crm.lead/create").length, 0);
  assert.equal(h.routeCalls("crm.lead/message_post").length, 0);
});

test("a valid zero-byte attachment accepts Odoo's false checksum and is posted", async () => {
  const h = harness();
  const message = { ...clone(email), attachments: [attachment("empty.txt", "text/plain", new Uint8Array()), clone(email.attachments[1])] };
  h.hooks.set("ir.attachment/create", async (params, next, state) => {
    const ids = await next();
    for (const id of ids) if (state.attachments.get(id).file_size === 0) state.attachments.get(id).checksum = false;
    return ids;
  });
  assert.equal((await h.run({}, cfg, destination, message)).status, "complete");
  assert.equal(h.database().attachments.get(101).checksum, false);
  assert.equal(h.routeCalls("ir.attachment/create")[0].params.vals_list[0].raw, "");
  assert.deepEqual(h.routeCalls("crm.lead/message_post")[0].params.attachment_ids, [101, 102]);
});

test("an explicit Odoo 403 rejection clears the attempted-write flag for a corrected retry", async () => {
  for (const [route, flag] of [["crm.lead/create", "attemptedCreate"], ["crm.lead/message_post", "attemptedPost"]]) {
    const h = harness();
    h.hooks.set(route, () => {
      h.hooks.delete(route);
      throw Object.assign(new Error("Odoo access denied"), { code: "odoo_error", status: 403 });
    });
    await assert.rejects(h.run(), /Odoo access denied/);
    assert.equal(h.journal()[flag], false);
    assert.equal((await h.run()).status, "complete");
    assert.equal(h.routeCalls(route).length, 2);
    assert.equal(h.database().leads.size, 1);
    assert.equal(h.database().messages.size, 1);
    assert.equal(h.database().attachments.size, email.attachments.length);
  }
});

test("known posted message IDs reconcile without scanning global history again", async () => {
 const h=harness(); await h.run(); const count=h.lookups.length;
 await h.run(); assert.equal(h.lookups.length,count);
 assert.equal(h.routeCalls("crm.lead/message_post").length,1);
});

test("deleted completed opportunity offers explicit reimport and creates only after confirmation", async()=>{
 const h=harness(); await h.run();
 h.database().messages.clear(); h.database().leads.clear(); h.database().attachments.clear();
 const oldCreates=h.routeCalls('crm.lead/create').length;
 await assert.rejects(h.run(),e=>e.canReimportDeleted===true);
 assert.equal(h.routeCalls('crm.lead/create').length,oldCreates);
 const before=h.lookups.length;
 const result=await h.run({reimportDeleted:true});
 assert.equal(result.status,'complete'); assert.equal(result.resId,42);
 assert.equal(h.lookups.length,before+1);
 assert.equal(h.routeCalls('crm.lead/create').length,oldCreates+1);
});
test("missing chatter email with surviving or archived opportunity never offers new import",async()=>{
 const h=harness(); await h.run(); h.database().messages.clear();
 for(const active of [true,false]){
  h.database().leads.get(41).active=active;
  await assert.rejects(h.run({reimportDeleted:true}),e=>!e.canReimportDeleted && /opportunity still exists/.test(e.message));
 }
 assert.equal(h.routeCalls('crm.lead/create').length,1);
});
test("permission or transport failures never authorize clearing completed import history",async()=>{
 const h=harness(); await h.run(); h.database().messages.clear();
 h.hooks.set('crm.lead/read',()=>{throw new Error('Access denied');});
 await assert.rejects(h.run({reimportDeleted:true}),/Access denied/);
 assert.equal(h.journal().complete,true);
 assert.equal(h.routeCalls('crm.lead/create').length,1);
});
test("a failed global check on explicit deleted-opportunity reimport preserves old journal",async()=>{
 let fail=false;
 const h=harness({lookupHook:()=>{if(fail)throw new Error('Lookup failed');return notFound();}});
 await h.run(); h.database().messages.clear();h.database().leads.clear();fail=true;
 await assert.rejects(h.run({reimportDeleted:true}),/Lookup failed/);
 assert.equal(h.journal().leadId,41);assert.equal(h.journal().complete,true);
 assert.equal(h.routeCalls('crm.lead/create').length,1);
});

test("a phantom id-only read cannot make a deleted opportunity appear to exist",async()=>{
 const h=harness(); await h.run();
 h.database().leads.clear();h.database().messages.clear();h.database().attachments.clear();
 let backedRead=false;
 h.hooks.set('crm.lead/read',async(params,next)=>{
  if(params.fields.length===1 && params.fields[0]==='id')return [{id:41}];
  backedRead=true; return next();
 });
 await assert.rejects(h.run(),e=>e.canReimportDeleted===true);
 assert.equal(backedRead,true);
 const probe=h.routeCalls('crm.lead/read').at(-1).params;
 assert.ok(probe.fields.includes('name'));
 assert.equal(probe.context.active_test,false);
 assert.equal(h.routeCalls('crm.lead/create').length,1);
 assert.equal((await h.run({reimportDeleted:true})).resId,42);
});
test("malformed stored-field existence response stays an error",async()=>{
 const h=harness();await h.run();h.database().messages.clear();
 h.hooks.set('crm.lead/read',()=>[{id:41}]);
 await assert.rejects(h.run(),e=>!e.canReimportDeleted && /invalid opportunity existence/.test(e.message));
 assert.equal(h.routeCalls('crm.lead/create').length,1);
 assert.equal(h.journal().complete,true);
});
