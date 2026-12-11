import { test } from "node:test";
import assert from "node:assert/strict";
import { createMessageIndicators, PUSHED_TAG } from "../lib/messageIndicators.js";

const CONFIG = { url: "https://test.odoo.invalid", db: "db", connectionUid: 2 };
const target = (id = 41) => ({ model: "sale.order", id, kind: "Quotation", name: `S${id}`, url: `${CONFIG.url}/odoo/sale.order/${id}` });
function event() {
  const listeners = [];
  return { addListener: listener => listeners.push(listener), fire: (...args) => Promise.all(listeners.map(listener => listener(...args))) };
}
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}
function fixture() {
  const headers = new Map([[1, { id: 1, headerMessageId: "<one@example.invalid>", tags: ["important"] }], [2, { id: 2, headerMessageId: "two@example.invalid", tags: [] }]]);
  const displayed = new Map([[10, 1]]), toolbar = new Map(), calls = [], updates = [], tags = [];
  const onMessagesDisplayed = event(), onChanged = event(), onRemoved = event();
  let cfg = { ...CONFIG };
  const state = tabId => { if (!toolbar.has(tabId)) toolbar.set(tabId, {});return toolbar.get(tabId); };
  const browser = {
    messageDisplayAction: {
      disable: async tabId => { state(tabId).enabled = false;calls.push(["disable", tabId]); },
      enable: async tabId => { state(tabId).enabled = true;calls.push(["enable", tabId]); },
      ...Object.fromEntries([["setLabel", "label"], ["setTitle", "title"], ["setBadgeText", "text"], ["setPopup", "popup"]].map(([method, property]) => [method, async value => { state(value.tabId)[property] = value[property];calls.push([method, value]); }])),
    },
    messageDisplay: { getDisplayedMessage: async tabId => structuredClone(headers.get(displayed.get(tabId)) || null), onMessagesDisplayed },
    messages: {
      get: async id => structuredClone(headers.get(id)),
      update: async (id, properties) => { updates.push({ id, ...structuredClone(properties) });Object.assign(headers.get(id), properties); },
      tags: {
        list: async () => structuredClone(tags),
        create: async (key, tag, color) => { tags.push({ key, tag, color });return key; },
      },
    },
    storage: { onChanged },
    tabs: { query: async () => [...displayed.keys()].map(id => ({ id })), onRemoved },
  };
  const listed = [];
  const links = { list: async (config, uid, mid) => { listed.push({ config, uid, mid });return [target(mid.startsWith("two") ? 42 : 41)]; } };
  const indicators = createMessageIndicators({ browser, links, readConfig: async () => structuredClone(cfg) });
  return { browser, links, indicators, headers, displayed, toolbar, calls, updates, tags, listed, setConfig: value => { cfg = value; } };
}

test("a saved single destination enables a direct link and preserves the latest message tags", async () => {
  const f = fixture();
  f.browser.messages.tags.create = async (key, tag, color) => {
    f.tags.push({ key, tag, color });
    f.headers.get(1).tags.push("work");
  };
  await f.indicators.refreshTab(10);
  assert.deepEqual(f.toolbar.get(10), { enabled: true, label: "Open in Odoo", title: "Open Quotation: S41 in Odoo", text: "✓", popup: "" });
  assert.deepEqual(f.updates, [{ id: 1, tags: ["important", "work", PUSHED_TAG] }]);
  assert.deepEqual(f.tags, [{ key: PUSHED_TAG, tag: "Pushed to Odoo", color: "#71639E" }]);
  assert.equal(f.listed[0].mid, "one@example.invalid");
  assert.equal(f.listed[0].uid, 2);
  await f.indicators.refreshTab(10);
  assert.equal(f.updates.length, 1, "viewing again does not rewrite existing tags");
});

test("several saved destinations use the record picker and a count", async () => {
  const f = fixture();
  f.links.list = async () => [target(), target(42)];
  await f.indicators.refreshTab(10);
  assert.equal(f.toolbar.get(10).label, "Open in Odoo (2)");
  assert.equal(f.toolbar.get(10).popup, "messageLinks.html");
  assert.equal(f.toolbar.get(10).text, "2");
  assert.equal(f.toolbar.get(10).enabled, true);
});

test("no successful links or no single displayed message leaves a neutral disabled button and no tag", async () => {
  const f = fixture();
  f.links.list = async () => [];
  await f.indicators.refreshTab(10);
  assert.equal(f.toolbar.get(10).enabled, false);
  assert.equal(f.toolbar.get(10).label, "Odooify");
  assert.equal(f.tags.length, 0);
  assert.equal(f.updates.length, 0);
  f.displayed.delete(10);
  await f.indicators.refreshTab(10);
  assert.equal(f.toolbar.get(10).enabled, false);
});

test("a stale numeric Thunderbird ID cannot tag another email or an external message", async () => {
  const f = fixture();
  assert.equal(await f.indicators.markMessage(1, "different@example.invalid"), false);
  assert.equal(f.tags.length, 0);
  f.browser.messages.tags.create = async () => { f.headers.get(1).headerMessageId = "new@example.invalid"; };
  assert.equal(await f.indicators.markMessage(1, "one@example.invalid"), false);
  assert.equal(f.updates.length, 0);
  f.headers.get(1).external = true;
  assert.equal(await f.indicators.markMessage(1, "new@example.invalid"), false);
  assert.equal(await f.indicators.markMessage(1, "<invalid id>"), false);
});

test("a slow previous selection cannot overwrite the next message's button", async () => {
  const f = fixture(), entered = deferred(), released = deferred();
  f.links.list = async (cfg, uid, mid) => {
    if (mid === "one@example.invalid") { entered.resolve();await released.promise;return [target()]; }
    return [target(42)];
  };
  const first = f.indicators.refreshTab(10);
  await entered.promise;
  f.displayed.set(10, 2);
  await f.indicators.refreshTab(10);
  released.resolve();await first;
  assert.equal(f.toolbar.get(10).title, "Open Quotation: S42 in Odoo");
  assert.deepEqual(f.updates.map(entry => entry.id), [2]);
});

test("a selection change during lookup is detected even before a display event", async () => {
  const f = fixture();
  f.links.list = async (cfg, uid, mid) => {
    if (mid === "one@example.invalid") f.displayed.set(10, 2);
    return [target(mid.startsWith("two") ? 42 : 41)];
  };
  await f.indicators.refreshTab(10);
  assert.equal(f.toolbar.get(10).title, "Open Quotation: S42 in Odoo");
  assert.deepEqual(f.updates.map(entry => entry.id), [2]);
});

test("an account change during lookup prevents painting or tagging the former account's link", async () => {
  const f = fixture();
  f.links.list = async (cfg, uid) => {
    if (uid === 2) { f.setConfig({ ...CONFIG, connectionUid: 3 });return [target()]; }
    return [];
  };
  await f.indicators.refreshTab(10);
  assert.equal(f.toolbar.get(10).enabled, false);
  assert.equal(f.updates.length, 0);
});

test("tag failures are reported separately and leave the record button usable", async () => {
  const f = fixture(), warnings = [], oldWarn = console.warn;
  console.warn = message => warnings.push(message);
  f.browser.messages.tags.list = async () => { throw new Error("Private mailbox detail"); };
  try {
    await assert.rejects(f.indicators.markMessage(1, "one@example.invalid"), /Private mailbox detail/);
    await f.indicators.refreshTab(10);
    assert.equal(f.toolbar.get(10).enabled, true);
    assert.equal(f.updates.length, 0);
    assert.deepEqual(warnings, ["Odooify could not update a local message indicator."]);
  } finally { console.warn = oldWarn; }
});

test("simultaneous successful imports share tag creation and retain separate message tags", async () => {
  const f = fixture(), entered = deferred(), released = deferred();
  let creates = 0;
  f.browser.messages.tags.create = async (key, tag, color) => {
    creates++;entered.resolve();await released.promise;f.tags.push({ key, tag, color });
  };
  const first = f.indicators.markMessage(1, "one@example.invalid");
  await entered.promise;
  const second = f.indicators.markMessage(2, "two@example.invalid");
  released.resolve();
  await Promise.all([first, second]);
  assert.equal(creates, 1);
  assert.deepEqual(f.headers.get(1).tags, ["important", PUSHED_TAG]);
  assert.deepEqual(f.headers.get(2).tags, [PUSHED_TAG]);
});

test("startup and relevant display/storage events update only open tabs using local reads", async () => {
  const f = fixture();
  await f.indicators.start();
  await f.indicators.start();
  assert.equal(f.listed.length, 1);
  await f.browser.storage.onChanged.fire({ unrelated: {} }, "local");
  await f.browser.storage.onChanged.fire({ elkorImportJournal: {} }, "sync");
  assert.equal(f.listed.length, 1);
  await f.browser.storage.onChanged.fire({ odooifyMessageLinks: {} }, "local");
  assert.equal(f.listed.length, 2);
  f.displayed.set(10, 2);
  await f.browser.messageDisplay.onMessagesDisplayed.fire({ id: 10 }, [f.headers.get(2)]);
  assert.equal(f.toolbar.get(10).title, "Open Quotation: S42 in Odoo");
});

test("a removed tab invalidates an in-flight lookup", async () => {
  const f = fixture(), entered = deferred(), released = deferred();
  await f.indicators.start();
  f.links.list = async () => { entered.resolve();await released.promise;return [target()]; };
  const updating = f.indicators.refreshTab(10);
  await entered.promise;
  await f.browser.tabs.onRemoved.fire(10);
  released.resolve();await updating;
  assert.equal(f.toolbar.get(10).enabled, false);
});

test("missing optional browser surfaces no-op and configuration failures leave controls disabled", async () => {
  const empty = createMessageIndicators({ browser: {}, links: {}, readConfig: async () => { throw new Error("Unexpected read"); } });
  await empty.start();await empty.refreshAll();await empty.refreshTab(1);
  assert.equal(await empty.markMessage(1, "one@example.invalid"), false);
  const f = fixture();f.setConfig({ ...CONFIG, connectionUid: null });
  await assert.rejects(f.indicators.refreshTab(10), /No saved Odoo account/);
  assert.equal(f.toolbar.get(10).enabled, false);
});

test("unconfigured startup stays active and recovers after settings are saved", async () => {
  const f = fixture(), oldWarn = console.warn;
  console.warn = () => {};
  try {
    f.setConfig({ ...CONFIG, connectionUid: null });
    await f.indicators.start();
    assert.equal(f.toolbar.get(10).enabled, false);
    f.setConfig({ ...CONFIG });
    await f.browser.storage.onChanged.fire({ apikey: {} }, "local");
    assert.equal(f.toolbar.get(10).enabled, true);
  } finally { console.warn = oldWarn; }
});

test("Thunderbird tab zero is supported independently of positive message IDs", async () => {
  const f = fixture();f.displayed.set(0, 1);
  await f.indicators.refreshTab(0);
  assert.equal(f.toolbar.get(0).enabled, true);
});
