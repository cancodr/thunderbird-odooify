// Elkor fork tests, added 2026-12-04. Licensed under GPL-2.0 with this project.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import {
  findMail,
  findMails,
  findMailOnRecord,
  getConnectionInfo,
  odooCall,
  testOdooConnection,
  truncateForLog,
} from "../lib/odooClient.js";

const cfg = { url: "https://odoo.example.com", apikey: "local-test-key" };
const realFetch = globalThis.fetch;
const realDebug = console.debug;

afterEach(() => {
  globalThis.fetch = realFetch;
  console.debug = realDebug;
});

function mockReplies(...replies) {
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url, body: JSON.parse(options.body) });
    assert.ok(replies.length, "Unexpected extra API request");
    const reply = replies.shift();
    if (reply instanceof Error) throw reply;
    return {
      ok: reply.ok ?? true,
      status: reply.status ?? 200,
      text: async () => reply.text ?? JSON.stringify(reply.data),
    };
  };
  return requests;
}

function row(messageId, id = 12, resId = 34) {
  return { id, message_id: `<${messageId}>`, model: "crm.lead", res_id: resId };
}

test("every unique normalized Message-ID has its own exact bounded query", async () => {
  const requests = mockReplies(
    { data: [row("first@example.com", 20, 30)] },
    { data: [row("second@example.com", 21, 31)] },
    { data: [] },
  );
  const found = await findMails(cfg, [
    "<first@example.com>",
    "first@example.com",
    " <second@example.com> ",
    "missing@example.com",
    "<second@example.com>",
  ]);
  assert.deepEqual(found, {
    "first@example.com": {
      status: "found", model: "crm.lead", resId: 30, odooMessageId: 20,
    },
    "second@example.com": {
      status: "found", model: "crm.lead", resId: 31, odooMessageId: 21,
    },
  });
  assert.equal(requests.length, 3);
  for (const [index, id] of [
    "first@example.com", "second@example.com", "missing@example.com",
  ].entries()) {
    assert.match(requests[index].url, /\/json\/2\/mail\.message\/search_read$/);
    assert.deepEqual(requests[index].body, {
      domain: [["message_id", "in", [`<${id}>`]]],
      fields: ["message_id", "model", "res_id"],
      order: "id desc",
      limit: 1,
    });
  }
});

test("an empty batch does not make an API request", async () => {
  const requests = mockReplies();
  assert.deepEqual(await findMails(cfg, []), {});
  assert.deepEqual(await findMails(cfg, null), {});
  assert.equal(requests.length, 0);
});

test("recovery lookups match only the selected record as well as the exact Message-ID", async () => {
  const requests = mockReplies({ data: [{...row("a@example.com"),model:"sale.order",res_id:703}] });
  const result = await findMailOnRecord(cfg,"a@example.com",{model:"sale.order",id:703});
  assert.equal(result.resId,703);
  assert.deepEqual(requests[0].body.domain,[["message_id","in",["<a@example.com>"]],["model","=","sale.order"],["res_id","=",703]]);
  mockReplies({ data: [row("a@example.com")] });
  await assert.rejects(findMailOnRecord(cfg,"a@example.com",{model:"sale.order",id:703}),/invalid message lookup/);
  const none = mockReplies();
  for (const target of [null,{model:"sale.order",id:0},{model:"sale/order",id:703}]) await assert.rejects(findMailOnRecord(cfg,"a@example.com",target),/valid Odoo record/);
  assert.equal(none.length,0);
});

test("missing status is returned only after a successful completed lookup", async () => {
  mockReplies({ data: [] });
  assert.deepEqual(await findMail(cfg, "<missing@example.com>"), {
    status: "not_found", model: false, resId: false, odooMessageId: null,
  });
});

test("lookup failure is propagated even after an earlier identifier matched", async () => {
  const failure = new Error("Connection interrupted");
  const requests = mockReplies({ data: [row("a@example.com")] }, failure);
  await assert.rejects(
    findMails(cfg, ["a@example.com", "b@example.com", "c@example.com"]),
    (error) => error === failure,
  );
  assert.equal(requests.length, 2, "lookup must stop, with no retry or partial result");
});

test("a permission error never becomes a missing result", async () => {
  mockReplies({ ok: false, status: 403, data: { message: "Access denied" } });
  await assert.rejects(findMail(cfg, "a@example.com"), {
    message: "Access denied", status: 403, code: "odoo_error",
  });
});

test("unexpected lookup shapes and mismatched identifiers are errors", async () => {
  for (const data of [
    false,
    {},
    "no match",
    [null],
    [row("wrong@example.com")],
    [row("a@example.com"), row("a@example.com", 11)],
    [{ ...row("a@example.com"), id: "12" }],
    [{ ...row("a@example.com"), model: undefined }],
    [{ ...row("a@example.com"), res_id: null }],
  ]) {
    mockReplies({ data });
    await assert.rejects(findMail(cfg, "a@example.com"), /invalid message lookup/);
  }
});

test("malformed identifiers are rejected before searching", async () => {
  const requests = mockReplies();
  for (const id of [null, undefined, "", " ", "<>", 12]) {
    await assert.rejects(findMail(cfg, id), /nonempty Message-ID/);
  }
  assert.equal(requests.length, 0);
});

test("identifier keys cannot use or alter object prototypes", async () => {
  mockReplies({ data: [] });
  assert.equal((await findMail(cfg, "toString")).status, "not_found");
  mockReplies({ data: [row("__proto__")] });
  const found = await findMails(cfg, ["__proto__"]);
  assert.equal(Object.getPrototypeOf(found), Object.prototype);
  assert.equal(found.__proto__.status, "found");
  assert.equal(found.__proto__.resId, 34);
});

test("non-JSON and null success responses cannot conceal a failed operation", async () => {
  for (const reply of [{ text: "<html>Sign in</html>" }, { text: "" }, { data: null }]) {
    mockReplies(reply);
    await assert.rejects(odooCall(cfg, "example/method", {}), {
      status: 200, code: "invalid_response",
    });
  }
});

test("generic JSON-2 calls retain legitimate false, numeric, and recordset values", async () => {
  for (const data of [false, 0, 42, [], [42], { uid: 7 }]) {
    mockReplies({ data });
    assert.deepEqual(await odooCall(cfg, "example/method", {}), data);
  }
});

test("JSON error messages remain visible without exposing a non-JSON response body", async () => {
  mockReplies({
    ok: false, status: 400,
    data: { error: { data: { message: "Too many messages to be processed." } } },
  });
  await assert.rejects(odooCall(cfg, "example/method", {}), {
    message: "Too many messages to be processed.", status: 400,
  });
  mockReplies({ ok: false, status: 502, text: "<html>private response contents</html>" });
  await assert.rejects(odooCall(cfg, "example/method", {}), {
    message: "Odoo request failed (HTTP 502).", status: 502,
  });
});

test("API diagnostics contain the route but no email content or credentials", async () => {
  const logs = [];
  console.debug = (...args) => logs.push(args.join(" "));
  mockReplies({ data: [42] });
  await odooCall(cfg, "mail.thread/message_process", {
    message: "PRIVATE EMAIL BODY", custom_values: { password: "PRIVATE PASSWORD" },
  });
  assert.match(logs.join("\n"), /mail\.thread\/message_process/);
  assert.doesNotMatch(logs.join("\n"), /PRIVATE|local-test-key/);
  const preview = truncateForLog({
    message: "PRIVATE EMAIL BODY", apikey: "PRIVATE KEY",
    nested: { authorization: "PRIVATE AUTH", body: "PRIVATE HTML" },
  });
  assert.doesNotMatch(preview, /PRIVATE/);
});

test("connection identity requires a positive authenticated user id", async () => {
  for (const data of [{}, [], false, { uid: 0 }, { uid: "7" }]) {
    const requests = mockReplies({ data });
    await assert.rejects(getConnectionInfo(cfg), /valid authenticated user/);
    assert.equal(requests.length, 1, "invalid identity must not be used in a read");
  }
  mockReplies({ data: { uid: 7 } });
  assert.deepEqual(await testOdooConnection(cfg), { uid: 7 });
  const requests = mockReplies(
    { data: { uid: 7, lang: "en_CA" } },
    { data: [{ id: 7, login: "paul@example.com", name: "Paul" }] },
  );
  const connection = await getConnectionInfo(cfg);
  assert.equal(connection.uid, 7);
  assert.equal(connection.userInfo.name, "Paul");
  assert.deepEqual(requests[1].body.ids, [7]);
});

test("request timing reports only route, duration and validated-response outcome", async () => {
  const events = [];
  const logs = [];
  console.debug = (...values) => logs.push(values.join(" "));
  const timed = { ...cfg, onRequestTiming: (event) => events.push(event) };
  mockReplies(
    { data: [42] },
    { ok: false, status: 403, data: { message: "PRIVATE SERVER ERROR" } },
    new Error("PRIVATE NETWORK ERROR"),
    { text: "PRIVATE INVALID RESPONSE" },
  );
  assert.deepEqual(await odooCall(timed, "crm.lead/create", {
    vals_list: [{ description: "PRIVATE EMAIL BODY" }],
  }), [42]);
  await assert.rejects(odooCall(timed, "crm.lead/create", {}), /PRIVATE SERVER ERROR/);
  await assert.rejects(odooCall(timed, "crm.lead/read", {}), /PRIVATE NETWORK ERROR/);
  await assert.rejects(odooCall(timed, "crm.lead/read", {}), /invalid JSON/);
  assert.deepEqual(events.map((event) => event.ok), [true, false, false, false]);
  for (const event of events) {
    assert.deepEqual(Object.keys(event).sort(), ["durationMs", "ok", "route"]);
    assert.equal(typeof event.route, "string");
    assert.equal(Number.isFinite(event.durationMs), true);
    assert.ok(event.durationMs >= 0);
  }
  assert.equal(events[0].route, "crm.lead/create");
  assert.equal(logs.filter((line) => /odooCall completed:/.test(line)).length, 4);
  assert.match(logs.join("\n"), /\d+ ms ok/);
  assert.match(logs.join("\n"), /\d+ ms failed/);
  assert.doesNotMatch(logs.join("\n"), /PRIVATE|local-test-key|odoo\.example\.com/);
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE|local-test-key|odoo\.example\.com/);
});

test("timing observers cannot change a successful write or mask a failed operation", async () => {
  for (const onRequestTiming of [
    () => { throw new Error("Observer failed"); },
    async () => { throw new Error("Asynchronous observer failed"); },
  ]) {
    const timed = { ...cfg, onRequestTiming };
    mockReplies({ data: [42] });
    assert.deepEqual(await odooCall(timed, "crm.lead/create", {}), [42]);
    mockReplies({ ok: false, status: 403, data: { message: "Original rejection" } });
    await assert.rejects(odooCall(timed, "crm.lead/create", {}), {
      message: "Original rejection", status: 403, code: "odoo_error",
    });
  }
  // Give rejecting asynchronous observers a full turn to expose an unhandled rejection.
  await new Promise((resolve) => setImmediate(resolve));
});
