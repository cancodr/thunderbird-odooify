// Elkor settings workflow checks, 2026-12-04. GPL-2.0.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { createFakeBrowser, settle } from "./helpers/fakeBrowser.js";
import { documentFromHtml } from "./helpers/fakeDom.js";
import { normalizeOdooAddress, normalizeOdooAlias } from "../lib/odooAddress.js";

const html = readFileSync(new URL("../options.html", import.meta.url), "utf8");
const script = readFileSync(new URL("../options.js", import.meta.url), "utf8")
  .replace(/^import .* from "\.\/lib\/odooAddress\.js";\r?\n/m, "");
const config = { url: "https://example.odoo.com", urlAlias: "", apikey: "local-test-key", db: null };
const details = {
  ok: true,
  uid: 27,
  userName: "Paul Korzycki",
  teams: [{ id: 3, name: "General" }, { id: 7, name: "Sales", recommended: true }],
  stages: [
    { id: 1, name: "Review", team_ids: [] },
    { id: 2, name: "New", team_ids: [3] },
    { id: 8, name: "New", team_ids: [7] },
    { id: 9, name: "Replied", team_ids: [3, 7] },
  ],
};

function openOptions(storage = {}, handler = async (message) => message.action === "testConnection" ? details : { ok: true }) {
  const fake = createFakeBrowser({ storage, onSendMessage: handler });
  const permissionRequests = [];
  fake.browser.permissions.request = async (request) => { permissionRequests.push(request); return true; };
  const document = documentFromHtml(html);
  const context = vm.createContext({ browser: fake.browser, document, URL, normalizeOdooAddress, normalizeOdooAlias });
  vm.runInContext(script, context);
  return { ...fake, el: (id) => document.getElementById(id), permissionRequests };
}

async function connect(page, values = config) {
  await settle();
  for (const name of ["url", "urlAlias", "db", "apikey"]) page.el(name).value = values[name] || "";
  await page.el("url").dispatch("input");
  await page.el("test").click();
}

const optionValues = (page, id) => page.el(id).options.map((option) => option.value);

test("debugging defaults off and saves independently without API calls or a connection test", async () => {
  const page=openOptions();await settle();
  assert.equal(page.el("enableDebugging").checked,false);
  assert.equal(page.el("enableDebugging").disabled,false);
  page.el("enableDebugging").checked=true;
  await page.el("enableDebugging").dispatch("change");
  assert.equal(page.storage.enableDebugging,true);
  assert.deepEqual(page.sentMessages,[]);
  assert.match(page.el("debuggingStatus").textContent,/enabled for new push windows/);
  page.el("enableDebugging").checked=false;
  await page.el("enableDebugging").dispatch("change");
  assert.equal(page.storage.enableDebugging,false);
  assert.equal(page.el("save").disabled,true);
});

test("saved debugging preference restores and a failed change preserves its prior value", async () => {
  const page=openOptions({enableDebugging:true});await settle();
  assert.equal(page.el("enableDebugging").checked,true);
  page.browser.storage.local.set=async()=>{throw new Error("Storage unavailable");};
  page.el("enableDebugging").checked=false;
  await page.el("enableDebugging").dispatch("change");
  assert.equal(page.el("enableDebugging").checked,true);
  assert.equal(page.storage.enableDebugging,true);
  assert.equal(page.el("enableDebugging").disabled,false);
  assert.match(page.el("debuggingStatus").textContent,/Could not save debugging preference/);
  assert.deepEqual(page.sentMessages,[]);
});

test("opening saved settings never contacts Odoo or enables an untested save", async () => {
  const page = openOptions({ ...config, crmTeamId: 7, crmStageId: 8, connectionUid: 27, connectionUserName: "Paul Korzycki" });
  assert.equal(page.el("test").disabled, true);
  await settle();
  assert.equal(page.el("test").disabled, false);
  assert.equal(page.el("apikey").value, config.apikey);
  assert.equal(page.el("save").disabled, true);
  assert.equal(page.el("crmTeamId").disabled, true);
  assert.match(page.el("assignedUser").textContent, /Saved account: Paul Korzycki/);
  assert.deepEqual(page.sentMessages, []);
  assert.deepEqual(page.permissionRequests, []);
});

test("connection testing normalizes an Odoo page URL and requests only that origin", async () => {
  const page = openOptions();
  await connect(page, { ...config, url: config.url + "/odoo" });
  assert.deepEqual(JSON.parse(JSON.stringify(page.permissionRequests)), [{ origins: [config.url + "/*"] }]);
  assert.deepEqual(page.sentMessages, [{ action: "testConnection", config }]);
  assert.equal(page.el("url").value, config.url);
  assert.equal(page.el("assignedUser").textContent, "Assigned to: Paul Korzycki");
  assert.equal(page.el("save").disabled, false);
});

test("an optional alias restores, normalizes and saves without requesting access to it", async () => {
  const page = openOptions({ ...config, urlAlias: "https://hub.elkor.net", crmTeamId: 7, crmStageId: 8 });
  await settle();
  assert.equal(page.el("urlAlias").value, "https://hub.elkor.net");
  assert.deepEqual(page.sentMessages, []);
  await connect(page, { ...config, urlAlias: " https://HUB.elkor.net/odoo/ " });
  assert.equal(page.el("urlAlias").value, "https://hub.elkor.net");
  assert.deepEqual(JSON.parse(JSON.stringify(page.permissionRequests)), [{ origins: [config.url + "/*"] }]);
  await page.el("settings").dispatch("submit");
  assert.deepEqual(page.sentMessages.at(-1), { action: "saveConfig", config: {
    ...config, urlAlias: "https://hub.elkor.net", crmTeamId: 7, crmStageId: 8,
  } });
});

test("comma-separated aliases restore, normalize and save with primary-only permissions", async () => {
  const aliases = "https://hub.elkor.net, https://portal.elkor.net, https://office.elkor.net";
  const page = openOptions({ ...config, urlAlias: aliases, crmTeamId: 7, crmStageId: 8 });
  await settle();
  assert.equal(page.el("urlAlias").value, aliases);
  assert.deepEqual(page.sentMessages, []);
  await connect(page, { ...config, urlAlias: " https://HUB.elkor.net/odoo/, https://portal.elkor.net/, , https://office.elkor.net, https://hub.elkor.net, " });
  assert.equal(page.el("urlAlias").value, aliases);
  assert.equal(page.el("save").disabled, false);
  assert.deepEqual(JSON.parse(JSON.stringify(page.permissionRequests)), [{ origins: [config.url + "/*"] }]);
  await page.el("settings").dispatch("submit");
  assert.deepEqual(page.sentMessages.at(-1), { action: "saveConfig", config: {
    ...config, urlAlias: aliases, crmTeamId: 7, crmStageId: 8,
  } });
});

test("one invalid alias in a list blocks testing before requesting site access", async () => {
  const page = openOptions();
  await connect(page, { ...config, urlAlias: "https://hub.elkor.net, http://portal.elkor.net, https://office.elkor.net" });
  assert.deepEqual(page.permissionRequests, []);
  assert.deepEqual(page.sentMessages, []);
  assert.equal(page.el("save").disabled, true);
  assert.match(page.el("testStatus").textContent, /HTTPS Odoo address alias/);
});

test("changing or removing the alias invalidates a connection test and can be saved after retesting", async () => {
  const page = openOptions();
  await connect(page, { ...config, urlAlias: "https://hub.elkor.net" });
  page.el("urlAlias").value = "";
  await page.el("urlAlias").dispatch("input");
  assert.equal(page.el("save").disabled, true);
  await page.el("settings").dispatch("submit");
  assert.equal(page.sentMessages.length, 1);
  await page.el("test").click();
  await page.el("settings").dispatch("submit");
  assert.equal(page.sentMessages.at(-1).config.urlAlias, "");
});

test("invalid alias addresses fail before permission requests or Odoo calls", async () => {
  for (const urlAlias of ["hub.elkor.net", "http://hub.elkor.net", "https://user:secret@hub.elkor.net", "https://hub.elkor.net/odoo/sales/1", "https://hub.elkor.net?db=other", "https://hub.elkor.net/#record"]) {
    const page = openOptions();
    await connect(page, { ...config, urlAlias });
    assert.deepEqual(page.permissionRequests, []);
    assert.deepEqual(page.sentMessages, []);
    assert.equal(page.el("save").disabled, true);
    assert.match(page.el("testStatus").textContent, /Odoo address alias/);
  }
});

test("an alias edit during connection testing cannot validate stale settings", async () => {
  let finish;
  const page = openOptions({}, () => new Promise(resolve => { finish = resolve; }));
  await settle();
  page.el("url").value = config.url;
  page.el("apikey").value = config.apikey;
  const testing = page.el("test").click();
  await settle();
  assert.equal(page.el("urlAlias").disabled, true);
  page.el("urlAlias").value = "https://hub.elkor.net";
  await page.el("urlAlias").dispatch("input");
  finish(details);
  await testing;
  assert.equal(page.el("save").disabled, true);
  assert.equal(page.el("urlAlias").disabled, false);
  assert.match(page.el("testStatus").textContent, /settings changed/);
});

test("only common stages and stages for the chosen sales team are offered", async () => {
  const page = openOptions();
  await connect(page);
  assert.equal(page.el("crmTeamId").value, "7");
  assert.deepEqual(optionValues(page, "crmStageId"), ["1", "8", "9"]);
  assert.equal(page.el("crmStageId").value, "8");
  page.el("crmTeamId").value = "3";
  await page.el("crmTeamId").dispatch("change");
  assert.deepEqual(optionValues(page, "crmStageId"), ["1", "2", "9"]);
  assert.equal(page.el("crmStageId").value, "2");
});

test("saving uses reviewed numeric team and stage IDs and delegates persistence to background", async () => {
  const page = openOptions();
  await connect(page);
  await page.el("settings").dispatch("submit");
  assert.deepEqual(page.sentMessages.at(-1), { action: "saveConfig", config: { ...config, crmTeamId: 7, crmStageId: 8 } });
  assert.match(page.el("status").textContent, /^Settings saved/);
  assert.deepEqual(page.storage, {});
  assert.equal(page.el("test").disabled, false);
});

test("saved selections are retained only when testing the same connection", async () => {
  const page = openOptions({ ...config, crmTeamId: 3, crmStageId: 9 });
  await settle();
  await page.el("test").click();
  assert.equal(page.el("crmTeamId").value, "3");
  assert.equal(page.el("crmStageId").value, "9");
  await connect(page, { ...config, url: "https://other.odoo.com" });
  assert.equal(page.el("crmTeamId").value, "7");
  assert.equal(page.el("crmStageId").value, "8");
});

test("changing credentials invalidates a successful test and blocks submission", async () => {
  const page = openOptions();
  await connect(page);
  page.el("apikey").value = "different-local-key";
  await page.el("apikey").dispatch("input");
  assert.equal(page.el("save").disabled, true);
  assert.equal(page.el("crmTeamId").disabled, true);
  await page.el("settings").dispatch("submit");
  assert.equal(page.sentMessages.length, 1);
  assert.match(page.el("status").textContent, /Test the current connection/);
});

test("an old connection response cannot validate settings changed during the request", async () => {
  let finish;
  const page = openOptions({}, () => new Promise((resolve) => { finish = resolve; }));
  await settle();
  page.el("url").value = config.url;
  page.el("apikey").value = config.apikey;
  const testing = page.el("test").click();
  await settle();
  assert.equal(page.el("url").disabled, true);
  page.el("url").value = "https://other.odoo.com";
  await page.el("url").dispatch("input");
  finish(details);
  await testing;
  assert.equal(page.el("save").disabled, true);
  assert.equal(page.el("test").disabled, false);
  assert.match(page.el("testStatus").textContent, /settings changed/);
});

test("plain HTTP, embedded credentials, and record paths fail before permission requests", async () => {
  for (const url of ["http://example.odoo.com", "https://user:secret@example.odoo.com", config.url + "/odoo/crm/4", "not a URL"]) {
    const page = openOptions();
    await connect(page, { ...config, url });
    assert.deepEqual(page.sentMessages, []);
    assert.deepEqual(page.permissionRequests, []);
    assert.equal(page.el("test").disabled, false);
    assert.equal(page.el("save").disabled, true);
    assert.ok(page.el("testStatus").textContent.length > 0);
  }
});

test("local HTTP remains usable for local development", async () => {
  const page = openOptions();
  await connect(page, { ...config, url: "http://localhost:8069/odoo/" });
  assert.equal(page.sentMessages[0].config.url, "http://localhost:8069");
  assert.equal(page.el("save").disabled, false);
});

test("denied site access leaves controls retryable without contacting Odoo", async () => {
  const page = openOptions();
  page.browser.permissions.request = async () => false;
  await connect(page);
  assert.deepEqual(page.sentMessages, []);
  assert.equal(page.el("test").disabled, false);
  assert.equal(page.el("save").disabled, true);
  assert.match(page.el("testStatus").textContent, /Allow access/);
});

test("connection errors clear busy state and remain visible", async () => {
  const page = openOptions({}, () => { throw new Error("Request timed out"); });
  await connect(page);
  assert.equal(page.el("url").disabled, false);
  assert.equal(page.el("test").disabled, false);
  assert.equal(page.el("save").disabled, true);
  assert.equal(page.el("testStatus").textContent, "Request timed out");
});

test("incomplete account and CRM responses cannot enable saving", async () => {
  for (const response of [undefined, { ok: true }, { ...details, uid: null }, { ...details, userName: "" }, { ...details, teams: [] }]) {
    const page = openOptions({}, () => response);
    await connect(page);
    assert.equal(page.el("save").disabled, true);
    assert.equal(page.el("test").disabled, false);
    assert.ok(page.el("testStatus").textContent.length > 0);
  }
});

test("a team with no available stage cannot be saved", async () => {
  const page = openOptions({}, () => ({ ...details, stages: [{ id: 2, name: "New", team_ids: [3] }] }));
  await connect(page);
  assert.equal(page.el("crmTeamId").value, "7");
  assert.equal(page.el("crmStageId").disabled, true);
  assert.equal(page.el("save").disabled, true);
  assert.match(page.el("destinationNote").textContent, /No CRM stage is available/);
  page.el("crmTeamId").value = "3";
  await page.el("crmTeamId").dispatch("change");
  assert.equal(page.el("save").disabled, false);
});

test("a failed save restores controls and allows a retry", async () => {
  const page = openOptions({}, (message) => message.action === "testConnection" ? details : { ok: false, error: "Could not save" });
  await connect(page);
  await page.el("settings").dispatch("submit");
  assert.equal(page.el("status").textContent, "Could not save");
  assert.equal(page.el("save").disabled, false);
  assert.equal(page.el("test").disabled, false);
});

test("server-supplied account and team labels are rendered as text", async () => {
  const label = "<img src=x onerror=alert(1)>";
  const page = openOptions({}, () => ({ ...details, userName: label, teams: [{ id: 3, name: label }] }));
  await connect(page);
  assert.equal(page.el("assignedUser").textContent, "Assigned to: " + label);
  assert.equal(page.el("assignedUser").children.length, 0);
  assert.equal(page.el("crmTeamId").options[0].textContent, label);
});
