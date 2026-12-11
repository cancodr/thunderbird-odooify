// Odoo reader destination picker behavior. GPL-2.0.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { createFakeBrowser, settle } from "./helpers/fakeBrowser.js";
import { documentFromHtml } from "./helpers/fakeDom.js";

const html = readFileSync(new URL("../messageLinks.html", import.meta.url), "utf8");
const script = readFileSync(new URL("../messageLinks.js", import.meta.url), "utf8");
const links = [
  { model: "sale.order", id: 703, kind: "Quotation", name: "S2609462", url: "https://test.odoo.com/odoo/sale.order/703" },
  { model: "account.move", id: 811, kind: "Invoice", name: "INV/2026/0042", url: "https://test.odoo.com/odoo/account.move/811" },
];

function openPage({ search = "", tabs = [{ id: 17 }], handler = message => message.action === "getMessageLinks" ? { ok: true, messageId: 123, links } : { ok: true } } = {}) {
  const fake = createFakeBrowser({ onSendMessage: handler });
  const queries = [];
  fake.browser.tabs = { query: async options => { queries.push(options); return tabs; } };
  const document = documentFromHtml(html);
  let closes = 0;
  const context = vm.createContext({ browser: fake.browser, document, URLSearchParams, location: { search }, window: { close: () => { closes++; } } });
  const loaded = vm.runInContext("(async () => {\n" + script + "\n})()", context);
  return { ...fake, document, queries, loaded, closes: () => closes, el: id => document.getElementById(id), buttons: () => document.query(el => el.tagName === "BUTTON") };
}

test("picker renders multiple destinations and opens only the selected record", async () => {
  const page = openPage();
  await page.loaded;
  assert.deepEqual(page.sentMessages, [{ action: "getMessageLinks", tabId: 17 }]);
  assert.equal(page.el("records").children.length, 2);
  assert.match(page.el("records").textContent, /QuotationS2609462/);
  assert.match(page.el("records").textContent, /InvoiceINV\/2026\/0042/);
  assert.equal(page.el("status").textContent, "");
  assert.equal(page.buttons()[1].ariaLabel, "Open Invoice: INV/2026/0042 in Odoo");
  await page.buttons()[1].click();
  assert.deepEqual(page.sentMessages[1], { action: "openMessageLink", tabId: 17, messageId: 123, model: "account.move", id: 811 });
  assert.equal(page.closes(), 1);
});

test("standalone picker retains its originating tab instead of the active popup window", async () => {
  const page = openPage({ search: "?tab=29", tabs: [{ id: 999 }] });
  await page.loaded;
  assert.equal(page.queries.length, 0);
  await page.buttons()[0].click();
  assert.equal(page.sentMessages[0].tabId, 29);
  assert.equal(page.sentMessages[1].tabId, 29);
});

test("missing and invalid source tabs show a useful error without requesting links", async () => {
  for (const options of [{ tabs: [] }, { search: "?tab=-1" }, { search: "?tab=29oops" }]) {
    const page = openPage(options);
    await page.loaded;
    assert.equal(page.sentMessages.length, 0);
    assert.equal(page.el("status").className, "error");
    assert.match(page.el("status").textContent, /email|source/);
  }
});

test("tab zero is supported for both toolbar popups and standalone pickers", async () => {
  for (const options of [{tabs:[{id:0}]},{search:"?tab=0"}]) {
    const page=openPage(options);
    await page.loaded;
    assert.equal(page.sentMessages[0].tabId,0);
    assert.equal(page.buttons().length,2);
  }
});

test("empty history and failed lookup do not render clickable destinations", async () => {
  for (const result of [{ ok: true, links: [] }, { ok: false, error: "The selected email changed. Reopen Open in Odoo." }, undefined]) {
    const page = openPage({ handler: () => result });
    await page.loaded;
    assert.equal(page.buttons().length, 0);
    assert.equal(page.closes(), 0);
    assert.match(page.el("status").textContent, result?.ok ? /No saved Odoo link/ : /changed|could not be loaded/);
  }
});

test("link labels are rendered as text and stored URLs are not used for navigation", async () => {
  const page = openPage({ handler: message => message.action === "getMessageLinks" ? { ok: true, messageId: 123, links: [{ ...links[0], kind: "<img onerror=alert(1)>", name: "<script>bad</script>", url: "javascript:alert(1)" }] } : { ok: true } });
  await page.loaded;
  assert.match(page.el("records").textContent, /<script>bad<\/script>/);
  assert.equal(page.document.query(el => ["SCRIPT", "IMG", "A"].includes(el.tagName)).length, 0);
  await page.buttons()[0].click();
  assert.equal("url" in page.sentMessages[1], false);
});

test("an in-flight open blocks duplicate clicks and an error keeps the picker available", async () => {
  let finish;
  const page = openPage({ handler: message => message.action === "getMessageLinks" ? { ok: true, messageId: 123, links } : new Promise(resolve => { finish = resolve; }) });
  await page.loaded;
  const first = page.buttons()[0].click();
  await settle();
  assert.ok(page.buttons().every(button => button.disabled));
  await page.buttons()[1].click();
  assert.equal(page.sentMessages.length, 2);
  finish({ ok: false, error: "The displayed email changed. Reopen Open in Odoo." });
  await first;
  assert.equal(page.closes(), 0);
  assert.ok(page.buttons().every(button => !button.disabled));
  assert.match(page.el("status").textContent, /displayed email changed/);
  assert.equal(page.el("status").className, "error");
});

test("a rejected request is shown without closing the picker", async () => {
  const page = openPage({ handler: message => { if (message.action === "getMessageLinks") return { ok: true, messageId: 123, links }; throw new Error("The source tab was closed."); } });
  await page.loaded;
  await page.buttons()[0].click();
  assert.match(page.el("status").textContent, /source tab was closed/);
  assert.equal(page.closes(), 0);
  assert.equal(page.buttons()[0].disabled, false);
});
