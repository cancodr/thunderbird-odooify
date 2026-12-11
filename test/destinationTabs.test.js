// Destination methods remain local until an explicit read or import. GPL-2.0.
import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import {createFakeBrowser, settle} from "./helpers/fakeBrowser.js";
import {documentFromHtml} from "./helpers/fakeDom.js";

const html = readFileSync(new URL("../import.html", import.meta.url), "utf8");
const script = readFileSync(new URL("../import.js", import.meta.url), "utf8");
const target = {model:"sale.order",id:703,kind:"Quotation",name:"S00703",customer:"Example customer",state:"Quotation",url:"https://test.odoo.com/odoo/sale.order/703"};
const preview = {ok:true,token:"destination-review",subject:"Customer enquiry",from:"Buyer <buyer@example.invalid>",replyTo:"buyer@example.invalid",date:"2026-12-11 12:00:00",owner:"Test user",team:"Sales",stage:"New",server:"https://test.odoo.com",hasReferences:false,attachments:[],recentTargets:[]};
const methods = ["url","search","recent"];

function openPage(handler = () => undefined) {
  const fake = createFakeBrowser({onSendMessage: async message => {
    const override = await handler(message);
    if (override !== undefined) return override;
    if (message.action === "prepareImport") return preview;
    if (message.action === "getRecordSearchTypes") return {ok:true,types:[{model:"sale.order",label:"Sales orders",global:true}]};
    if (message.action === "checkRecordTarget") return {ok:true,target};
    if (message.action === "searchRecordTargets") return {ok:true,results:[target],truncated:false,failures:[]};
    return {ok:true};
  }});
  const document = documentFromHtml(html);
  const context = vm.createContext({browser:fake.browser,document,URLSearchParams,URL,location:{search:"?message=123&mode=existing"},window:{close(){}}});
  const loaded = vm.runInContext("(async () => {\n" + script + "\n})()", context);
  return {...fake,document,el:id => document.getElementById(id),loaded};
}
const requests = (page, action) => page.sentMessages.filter(message => message.action === action);
async function ready(page) {await page.loaded;await settle();}
async function tab(page, method) {await page.el(method + "Tab").click();await settle();}
function selected(page, expected) {
  for (const method of methods) {
    assert.equal(page.el(method + "Tab").ariaSelected,String(method === expected),method + " selection");
    assert.equal(page.el(method + "Tab").tabIndex,method === expected ? 0 : -1,method + " keyboard stop");
    assert.equal(page.el(method + "Panel").hidden,method !== expected,method + " panel");
  }
}
async function checkUrl(page) {
  page.el("targetUrl").value = target.url;
  await page.el("targetUrl").dispatch("input");
  await page.el("checkTarget").click();await settle();
}

test("a fresh existing-record review starts on URL with expanded email and an available empty Recent tab", async () => {
  const page = openPage();await ready(page);
  selected(page,"url");
  assert.equal(page.el("emailDetails").open,true);
  assert.equal(page.el("recentTab").disabled,false);
  await tab(page,"recent");selected(page,"recent");
  assert.equal(page.el("recentEmpty").hidden,false);
  await tab(page,"url");selected(page,"url");
  assert.equal(requests(page,"getRecordSearchTypes").length,0);
  assert.equal(requests(page,"searchRecordTargets").length,0);
  assert.equal(requests(page,"checkRecordTarget").length,0);
  assert.equal(requests(page,"importOpportunity").length,0);
  assert.equal(page.el("add").disabled,true);
});

test("switching methods preserves drafts and the visible checked destination without another read", async () => {
  const page = openPage();await ready(page);
  await tab(page,"search");
  page.el("recordQuery").value = "Northwind";await page.el("recordQuery").dispatch("input");
  page.el("recordType").value = "sale.order";await page.el("recordType").dispatch("change");
  await tab(page,"url");await checkUrl(page);
  assert.equal(page.el("add").disabled,false);
  const calls = page.sentMessages.length;
  for (const method of ["search","recent","url"]) {
    await tab(page,method);selected(page,method);
    assert.equal(page.el("targetPreview").hidden,false);
    assert.equal(page.el("targetName").textContent,target.name);
    assert.equal(page.el("add").disabled,false);
  }
  assert.equal(page.el("recordQuery").value,"Northwind");
  assert.equal(page.el("recordType").value,"sale.order");
  assert.equal(page.el("targetUrl").value,target.url);
  assert.equal(page.sentMessages.length,calls);
  assert.equal(requests(page,"searchRecordTargets").length,0);
  assert.equal(requests(page,"importOpportunity").length,0);
});

test("editing another method invalidates a checked target instead of attaching to a hidden stale choice", async () => {
  const page = openPage();await ready(page);await checkUrl(page);
  await tab(page,"search");
  page.el("recordQuery").value = "Another record";await page.el("recordQuery").dispatch("input");
  assert.equal(page.el("targetPreview").hidden,true);
  assert.equal(page.el("add").disabled,true);
  await page.el("add").click();
  assert.equal(requests(page,"importOpportunity").length,0);
  assert.equal(requests(page,"searchRecordTargets").length,0);
});

test("destination keyboard navigation wraps with one keyboard stop and no implicit search", async () => {
  const page = openPage();await ready(page);
  await page.el("urlTab").dispatch("keydown",{key:"ArrowLeft"});selected(page,"recent");
  assert.equal(page.document.activeElement,page.el("recentTab"));
  await page.el("recentTab").dispatch("keydown",{key:"ArrowRight"});selected(page,"url");
  await page.el("urlTab").dispatch("keydown",{key:"End"});selected(page,"recent");
  await page.el("recentTab").dispatch("keydown",{key:"Home"});selected(page,"url");
  assert.equal(requests(page,"getRecordSearchTypes").length,0);
  await page.el("urlTab").dispatch("keydown",{key:"ArrowRight"});await settle();selected(page,"search");
  assert.equal(page.document.activeElement,page.el("searchTab"));
  assert.equal(requests(page,"getRecordSearchTypes").length,1);
  assert.equal(requests(page,"searchRecordTargets").length,0);
  assert.equal(requests(page,"importOpportunity").length,0);
});

test("a destination check locks method changes until its exact result is shown", async () => {
  let finish;
  const page = openPage(message => message.action === "checkRecordTarget" ? new Promise(resolve => {finish=resolve;}) : undefined);
  await ready(page);page.el("targetUrl").value=target.url;
  const checking = page.el("checkTarget").click();await settle();
  for (const method of methods) assert.equal(page.el(method + "Tab").disabled,true,method);
  await page.el("searchTab").click();
  await page.el("urlTab").dispatch("keydown",{key:"ArrowRight"});
  selected(page,"url");
  assert.equal(requests(page,"getRecordSearchTypes").length,0);
  assert.equal(page.el("add").disabled,true);
  finish({ok:true,target});await checking;await settle();
  assert.equal(page.el("targetName").textContent,target.name);
  for (const method of methods) assert.equal(page.el(method + "Tab").disabled,false,method);
  assert.equal(page.el("add").disabled,false);
});

test("an in-flight search cannot be hidden by a synthetic tab key event or trigger a second search", async () => {
  let finish;
  const page = openPage(message => message.action === "searchRecordTargets" ? new Promise(resolve => {finish=resolve;}) : undefined);
  await ready(page);await tab(page,"search");page.el("recordQuery").value="S00703";
  const searching = page.el("searchRecords").click();await settle();
  for (const method of methods) assert.equal(page.el(method + "Tab").disabled,true,method);
  await page.el("urlTab").click();
  await page.el("searchTab").dispatch("keydown",{key:"ArrowLeft"});
  await page.el("recordQuery").dispatch("keydown",{key:"Enter"});
  selected(page,"search");
  assert.equal(requests(page,"searchRecordTargets").length,1);
  finish({ok:true,results:[target],truncated:false,failures:[]});await searching;await settle();
  selected(page,"search");
  assert.equal(page.el("add").disabled,true);
  assert.equal(requests(page,"checkRecordTarget").length,0);
  for (const method of methods) assert.equal(page.el(method + "Tab").disabled,false,method);
});

test("an unfinished saved destination is restored in URL and still requires a fresh check", async () => {
  const page = openPage(message => message.action === "prepareImport" ? {...preview,targetUrl:target.url,selectionLocked:true,selectionNotice:"Reconcile this unfinished import before changing its destination."} : undefined);
  await ready(page);selected(page,"url");
  assert.equal(page.el("targetUrl").value,target.url);
  assert.equal(page.el("add").disabled,true);
  assert.equal(requests(page,"checkRecordTarget").length,0);
  assert.equal(requests(page,"getRecordSearchTypes").length,0);
  assert.equal(requests(page,"importOpportunity").length,0);
});
