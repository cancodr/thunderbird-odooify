// Elkor connection performance and safety tests, added 2026-12-07. GPL-2.0.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { connectionDetails, currentDestination } from "../lib/crmConfig.js";

const cfg = {
  url: "https://odoo.example.invalid", db: "test-db", apikey: "local-test-key",
  crmTeamId: 3, crmStageId: 7, connectionUid: 2, connectionUserName: "Paul Test",
};
const team = { id: 3, name: "Sales", use_opportunities: true, active: true };
const stage = { id: 7, name: "New", team_ids: [3] };
const realFetch = globalThis.fetch;
const realDebug = console.debug;

afterEach(() => {
  globalThis.fetch = realFetch;
  console.debug = realDebug;
});

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function mockRoutes(overrides = {}) {
  const requests = [];
  const routes = {
    "res.users/context_get": { uid: 2 },
    "res.users/read": [{ id: 2, name: "Paul Test", login: "paul@example.invalid" }],
    "crm.team/search_read": [{ id: 3, name: "Sales" }],
    "crm.stage/search_read": [stage],
    "crm.team/read": [team],
    "crm.stage/read": [stage],
    ...overrides,
  };
  console.debug = () => {};
  globalThis.fetch = async (url, options) => {
    const route = String(url).split("/json/2/")[1];
    const body = JSON.parse(options.body);
    requests.push({ route, body });
    assert.ok(Object.hasOwn(routes, route), `Unexpected API operation ${route}`);
    const handler = routes[route];
    const data = await (typeof handler === "function" ? handler(body) : handler);
    return { ok: true, status: 200, text: async () => JSON.stringify(data) };
  };
  return requests;
}

test("settings start account, team and stage reads independently", async () => {
  const context = deferred();
  const teams = deferred();
  const stages = deferred();
  const requests = mockRoutes({
    "res.users/context_get": () => context.promise,
    "crm.team/search_read": () => teams.promise,
    "crm.stage/search_read": () => stages.promise,
  });
  const pending = connectionDetails(cfg);
  try {
    assert.deepEqual(requests.map((request) => request.route), [
      "res.users/context_get", "crm.team/search_read", "crm.stage/search_read",
    ]);
  } finally {
    context.resolve({ uid: 2 });
    teams.resolve([{ id: 3, name: "Sales" }]);
    stages.resolve([stage]);
  }
  const result = await pending;
  assert.equal(result.uid, 2);
  assert.equal(result.userName, "Paul Test");
  assert.equal(requests.length, 4, "the display-name read still follows authenticated identity");
});

test("each import validates only the selected destination and current identity in parallel", async () => {
  const context = deferred();
  const teams = deferred();
  const stages = deferred();
  const requests = mockRoutes({
    "res.users/context_get": () => context.promise,
    "crm.team/read": () => teams.promise,
    "crm.stage/read": () => stages.promise,
  });
  const pending = currentDestination(cfg);
  try {
    assert.deepEqual(requests, [
      { route: "res.users/context_get", body: {} },
      { route: "crm.team/read", body: { ids: [3], fields: ["id", "name", "use_opportunities", "active"] } },
      { route: "crm.stage/read", body: { ids: [7], fields: ["id", "name", "team_ids"] } },
    ]);
  } finally {
    context.resolve({ uid: 2 });
    teams.resolve([team]);
    stages.resolve([stage]);
  }
  assert.deepEqual(await pending, { uid: 2, userName: "Paul Test", team, stage });
  assert.equal(requests.length, 3, "no all-team list or display-name read is needed");
});

test("saved identity is required and the live account must match it", async () => {
  let requests = mockRoutes();
  for (const connectionUid of [undefined, null, 0, "2"]) {
    await assert.rejects(currentDestination({ ...cfg, connectionUid }), /identify your Odoo account/);
  }
  assert.equal(requests.length, 0, "unbound settings cannot contact Odoo");
  requests = mockRoutes({ "res.users/context_get": { uid: 99 } });
  await assert.rejects(currentDestination(cfg), /connected Odoo user changed/);
  assert.equal(requests.length, 3);
});

test("malformed live identities cannot validate a destination", async () => {
  for (const context of [{}, [], false, { uid: 0 }, { uid: "2" }]) {
    mockRoutes({ "res.users/context_get": context });
    await assert.rejects(currentDestination(cfg), /valid authenticated user/);
  }
});

test("a missing, archived, disabled or malformed selected team is rejected", async () => {
  for (const teams of [
    [], {}, [null], [team, team], [{ ...team, id: 4 }],
    [{ ...team, use_opportunities: false }], [{ ...team, use_opportunities: "true" }],
    [{ ...team, active: false }], [{ ...team, active: undefined }],
    [{ ...team, name: null }],
  ]) {
    mockRoutes({ "crm.team/read": teams });
    await assert.rejects(currentDestination(cfg), /selected CRM team/);
  }
});

test("missing, malformed or wrong-team stages cannot validate a destination", async () => {
  for (const stages of [
    [], {}, [null], [stage, stage], [{ ...stage, id: 8 }],
    [{ ...stage, team_ids: null }], [{ ...stage, team_ids: ["3"] }],
    [{ ...stage, name: null }],
  ]) {
    mockRoutes({ "crm.stage/read": stages });
    await assert.rejects(currentDestination(cfg), /selected CRM stage/);
  }
  mockRoutes({ "crm.stage/read": [{ ...stage, team_ids: [4] }] });
  await assert.rejects(currentDestination(cfg), /selected CRM team or stage/);
});

test("a global stage is valid and a missing saved name has an identity-safe label", async () => {
  mockRoutes({ "crm.stage/read": [{ ...stage, team_ids: [] }] });
  const result = await currentDestination({ ...cfg, connectionUserName: "" });
  assert.equal(result.uid, 2);
  assert.equal(result.userName, "Odoo user 2");
  assert.deepEqual(result.stage.team_ids, []);
});

test("failed destination reads remain errors rather than using cached metadata", async () => {
  for (const route of ["res.users/context_get", "crm.team/read", "crm.stage/read"]) {
    const failure = new Error("Read denied");
    const requests = mockRoutes({ [route]: () => { throw failure; } });
    await assert.rejects(currentDestination(cfg), (error) => error === failure);
    assert.equal(requests.length, 3);
  }
});

test("parallel settings reads still reject missing lists and excessive result counts", async () => {
  for (const override of [
    { "crm.team/search_read": {} },
    { "crm.stage/search_read": [] },
    { "crm.team/search_read": Array.from({ length: 501 }, () => ({ id: 3, name: "Sales" })) },
  ]) {
    mockRoutes(override);
    await assert.rejects(connectionDetails(cfg), /invalid CRM configuration|No accessible|Too many/);
  }
});
