// Elkor import-page behavior and outcome checks, updated 2026-12-07. GPL-2.0.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { createFakeBrowser, settle } from "./helpers/fakeBrowser.js";
import { documentFromHtml } from "./helpers/fakeDom.js";

const html = readFileSync(new URL("../import.html", import.meta.url), "utf8");
const script = readFileSync(new URL("../import.js", import.meta.url), "utf8");
const preview = {
  ok: true, token: "test-preview-token", subject: "Customer enquiry", from: "Buyer <buyer@example.com>",
  replyTo: "Enquiries <enquiries@example.com>", date: "2026-12-04 12:34:56", owner: "Paul Korzycki",
  team: "Sales", stage: "New", server: "https://test.odoo.com", hasReferences: true,
  attachments: [{ name: "specification.pdf", size: 2500 }, { name: "diagram.png", size: 900 }],
};
const success = { ok: true, status: "complete", url: "https://test.odoo.com/odoo/crm.lead/41" };

function openPage(handler = async (message) => message.action === "prepareImport" ? preview : success, environment = {}, storage = {}) {
  const fake = createFakeBrowser({ onSendMessage: message => message.action === "getRecordSearchTypes" ? {ok:true,types:[]} : handler(message), storage });
  const { beforeLoad, ...globals } = environment;
  beforeLoad?.(fake.browser);
  const document = documentFromHtml(html);
  let closeCalls = 0;
  const context = vm.createContext({
    browser: fake.browser, document, URLSearchParams, URL,
    location: { search: "?message=123" }, window: { close: () => { closeCalls += 1; } },
    ...globals,
  });
  // The production module's final `await load()` runs unchanged inside this async wrapper.
  const loaded = vm.runInContext("(async () => {\n" + script + "\n})()", context);
  return { ...fake, el: (id) => document.getElementById(id), loaded, closeCalls: () => closeCalls };
}
const openDebugPage = (handler, environment = {}) => openPage(handler, environment, {enableDebugging:true});

test("timing diagnostics are disabled by default and cannot shift the normal review during a push", async () => {
  let finish;
  const page = openPage(message=>message.action === "prepareImport" ? {...preview,diagnostic:{elapsedMs:12}} : new Promise(resolve=>{finish=resolve;}));
  await page.loaded;
  assert.equal(page.el("debugTabs").hidden,true);
  assert.equal(page.el("debugPanel").hidden,true);
  assert.equal(page.el("reviewPanel").hidden,false);
  assert.doesNotMatch(page.el("timingDetails").textContent,/Elapsed/);
  const pushing=page.el("add").click();await settle();
  assert.equal(page.el("debugTabs").hidden,true);
  assert.equal(page.el("debugPanel").hidden,true);
  assert.equal(page.el("reviewPanel").hidden,false);
  finish({...success,diagnostic:{elapsedMs:500}});await pushing;
  assert.equal(page.el("debugTabs").hidden,true);
  assert.equal(page.el("debugPanel").hidden,true);
  assert.equal(page.el("reviewPanel").hidden,false);
  assert.doesNotMatch(page.el("timingDetails").textContent,/Elapsed/);
});

test("enabled diagnostics stay in their own tab without changing the selected view during progress", async () => {
  let finish;
  const page=openDebugPage(message=>message.action === "prepareImport" ? {...preview,diagnostic:{elapsedMs:12}} : new Promise(resolve=>{finish=resolve;}));
  await page.loaded;
  assert.equal(page.el("debugTabs").hidden,false);
  assert.equal(page.el("debugPanel").hidden,true);
  await page.el("debugTab").click();
  assert.equal(page.el("debugPanel").hidden,false);
  assert.equal(page.el("reviewPanel").hidden,true);
  assert.match(page.el("timingDetails").textContent,/Elapsed: 12 ms/);
  const pushing=page.el("add").click();await settle();
  assert.equal(page.el("debugTabs").hidden,false);
  assert.equal(page.el("debugPanel").hidden,false);
  assert.match(page.el("timingDetails").textContent,/Operation in progress/);
  finish({...success,diagnostic:{elapsedMs:500}});await pushing;
  assert.equal(page.el("debugPanel").hidden,false);
  assert.equal(page.el("reviewPanel").hidden,true);
  assert.match(page.el("timingDetails").textContent,/Elapsed: 500 ms/);
  await page.el("reviewTab").click();
  assert.equal(page.el("reviewPanel").hidden,false);
  assert.equal(page.el("debugPanel").hidden,true);
  assert.equal(page.el("reviewTab").ariaSelected,"true");
});

test("unavailable local preferences leave debugging hidden without preventing the push", async () => {
  const page=openPage(undefined,{beforeLoad:browser=>{browser.storage.local.get=async()=>{throw new Error("Storage unavailable");};}});
  await page.loaded;
  assert.equal(page.el("debugTabs").hidden,true);
  assert.equal(page.el("reviewPanel").hidden,false);
  await page.el("add").click();
  assert.equal(page.el("open").href,success.url);
});

test("debugging tabs support keyboard navigation without initiating another request", async () => {
  const page=openDebugPage();await page.loaded;
  await page.el("reviewTab").dispatch("keydown",{key:"ArrowRight"});
  assert.equal(page.el("debugPanel").hidden,false);
  assert.equal(page.el("debugTab").tabIndex,0);
  await page.el("debugTab").dispatch("keydown",{key:"Home"});
  assert.equal(page.el("reviewPanel").hidden,false);
  assert.equal(page.el("reviewTab").tabIndex,0);
  assert.equal(page.sentMessages.length,1);
});

test("loading shows the reviewed owner, team, stage, sender and preserved files", async () => {
  const page = openPage();
  await page.loaded;
  const { requestId, ...request } = page.sentMessages[0];
  assert.equal(typeof requestId, "string");
  assert.ok(requestId.length > 0);
  assert.deepEqual(request, { action: "prepareImport", messageId: 123, checkStatus:false });
  assert.equal(page.el("review").hidden, false);
  assert.equal(page.el("title").value, preview.subject);
  for (const [id, expected] of [["owner", preview.owner], ["team", preview.team], ["stage", preview.stage], ["from", preview.from], ["reply", preview.replyTo], ["server", preview.server]]) {
    assert.equal(page.el(id).textContent, expected);
  }
  assert.equal(page.el("date").textContent, preview.date + " UTC");
  assert.equal(page.el("thread").hidden, false);
  assert.equal(page.el("attachmentsSection").hidden, false);
  assert.deepEqual(page.el("files").children.map((item) => item.textContent), ["specification.pdf (3 KiB)", "diagram.png (1 KiB)"]);
  assert.equal(page.el("add").disabled, false);
  assert.equal(page.el("check").disabled, false);
  assert.equal(page.el("open").style.display, "none");
});

test("email and account labels are inserted as text rather than HTML", async () => {
  const malicious = '<img src=x onerror="alert(1)">';
  const page = openPage(() => ({ ...preview, subject: malicious, from: malicious, owner: malicious, team: malicious, stage: malicious, attachments: [{ name: malicious, size: 20 }] }));
  await page.loaded;
  assert.equal(page.el("title").value, malicious);
  for (const id of ["from", "owner", "team", "stage"]) {
    assert.equal(page.el(id).textContent, malicious);
    assert.equal(page.el(id).children.length, 0);
  }
  assert.equal(page.el("files").children[0].textContent, malicious + " (1 KiB)");
  assert.equal(page.el("files").children[0].children[0].children[1].tagName, "#TEXT");
});

test("an email without attachments hides the entire attachment section while retaining timing details", async () => {
  const page = openDebugPage((message) => message.action === "prepareImport"
    ? { ...preview, attachments: [], diagnostic: { elapsedMs: 125, steps: [{ label: "Check existing email", durationMs: 100, ok: true }] } }
    : { ...success, diagnostic: { elapsedMs: 500 } });
  await page.loaded;
  assert.equal(page.el("review").hidden, false);
  assert.equal(page.el("attachmentsSection").hidden, true);
  assert.equal(page.el("files").children.length, 0);
  assert.equal(page.el("add").disabled, false);
  assert.equal(page.el("diagnostics").hidden, false);
  assert.equal(page.el("debugPanel").hidden, true);
  assert.match(page.el("timingDetails").textContent, /Elapsed: 125 ms/);
  await page.el("add").click();
  assert.equal(page.el("attachmentsSection").hidden, true);
  assert.equal(page.el("open").style.display, "inline");
  assert.equal(page.el("check").disabled, false);
  assert.match(page.el("timingDetails").textContent, /Elapsed: 500 ms/);
});

test("an EML that was an actual email attachment is displayed without filtering by extension", async () => {
  const page = openPage(() => ({ ...preview, attachments: [{ name: "forwarded-client-email.eml", size: 2000 }] }));
  await page.loaded;
  assert.equal(page.el("attachmentsSection").hidden, false);
  assert.deepEqual(page.el("files").children.map((item) => item.textContent), ["forwarded-client-email.eml (2 KiB)"]);
});

test("Recheck clears an old attachment list when the refreshed email has no attachments", async () => {
  let checks = 0;
  const page = openPage(() => ++checks === 1 ? preview : { ...preview, attachments: [] });
  await page.loaded;
  assert.equal(page.el("attachmentsSection").hidden, false);
  await page.el("check").click();
  assert.equal(page.el("attachmentsSection").hidden, true);
  assert.equal(page.el("files").children.length, 0);
  assert.equal(page.el("check").disabled, false);
  assert.equal(page.el("add").disabled, false);
});

test("lookup errors restore Recheck and leave Add disabled", async () => {
  for (const failure of [() => ({ ok: false, error: "Odoo lookup timed out" }), () => { throw new Error("Connection unavailable"); }]) {
    const page = openPage(failure);
    await page.loaded;
    assert.match(page.el("status").textContent, /timed out|Connection unavailable/);
    assert.equal(page.el("status").className, "error");
    assert.equal(page.el("add").disabled, true);
    assert.equal(page.el("check").disabled, false);
    assert.equal(page.el("review").hidden, true);
    assert.equal(page.el("open").style.display, "none");
  }
});

test("an existing record exposes its link while Add remains disabled", async () => {
  const url = "https://test.odoo.com/odoo/crm.lead/73";
  const page = openPage(() => ({ ...preview, existing: { status: "found", url } }));
  await page.loaded;
  assert.equal(page.el("open").href, url);
  assert.equal(page.el("open").style.display, "inline");
  assert.match(page.el("status").textContent, /already in Odoo/);
  assert.equal(page.el("add").disabled, true);
  await page.el("add").click();
  assert.equal(page.sentMessages.length, 1);
});

test("a user-reviewed title is sent with the opaque preparation token", async () => {
  const page = openPage();
  await page.loaded;
  assert.equal(page.el("title").disabled, false);
  page.el("title").value = "Power monitor enquiry for new project";
  await page.el("add").click();
  const { requestId, ...request } = page.sentMessages.at(-1);
  assert.notEqual(requestId, page.sentMessages[0].requestId);
  assert.deepEqual(request, {
    action: "importOpportunity", token: preview.token, selectedAttachments: [0, 1], checkedAttachments:[0, 1], removeAttachments:false, title: "Power monitor enquiry for new project",
  });
  assert.equal(page.el("title").disabled, false);
  assert.equal(page.el("check").disabled, false);
});

test("a pending commit prevents another Add or Recheck until its outcome returns", async () => {
  let finish;
  const page = openPage((message) => message.action === "prepareImport" ? preview : new Promise((resolve) => { finish = resolve; }));
  await page.loaded;
  const importing = page.el("add").click();
  await settle();
  assert.equal(page.el("add").disabled, true);
  assert.equal(page.el("check").disabled, true);
  assert.equal(page.el("title").disabled, true);
  await page.el("add").click();
  await page.el("check").click();
  assert.equal(page.sentMessages.filter((message) => message.action === "importOpportunity").length, 1);
  finish(success);
  await importing;
  assert.equal(page.el("check").disabled, false);
  assert.equal(page.el("title").disabled, false);
});

test("unknown commit outcomes clear busy controls and require Recheck before continuation", async () => {
  let preparations = 0;
  const page = openPage((message) => {
    if (message.action === "prepareImport") return { ...preview, token: "token-" + ++preparations };
    throw new Error("The upload response was lost");
  });
  await page.loaded;
  await page.el("add").click();
  assert.match(page.el("status").textContent, /response was lost/);
  assert.match(page.el("status").textContent, /Recheck status/);
  assert.equal(page.el("status").className, "error");
  assert.equal(page.el("add").disabled, true);
  assert.equal(page.el("check").disabled, false);
  assert.equal(page.el("title").disabled, false);
  await page.el("check").click();
  assert.equal(page.el("add").disabled, false);
  assert.equal(page.el("add").textContent, "Continue / reconcile import");
  assert.match(page.el("status").textContent, /reconcil/);
  await page.el("add").click();
  assert.equal(page.sentMessages.at(-1).token, "token-2");
});

test("an unsuccessful commit result also restores Recheck without enabling a direct retry", async () => {
  const page = openPage((message) => message.action === "prepareImport" ? preview : { ok: false, error: "Creation may have completed" });
  await page.loaded;
  await page.el("add").click();
  assert.match(page.el("status").textContent, /Creation may have completed/);
  assert.equal(page.el("add").disabled, true);
  assert.equal(page.el("check").disabled, false);
  assert.equal(page.el("title").disabled, false);
});

test("a committed email found on Recheck offers its record without another write", async () => {
  let committed = false;
  const page = openPage((message) => {
    if (message.action === "prepareImport") return committed ? { ...preview, existing: { url: success.url } } : preview;
    committed = true;
    return { ok: false, error: "The response was lost" };
  });
  await page.loaded;
  await page.el("add").click();
  await page.el("check").click();
  assert.equal(page.el("open").href, success.url);
  assert.equal(page.el("add").disabled, true);
  await page.el("add").click();
  assert.equal(page.sentMessages.filter((message) => message.action === "importOpportunity").length, 1);
});

test("successful import offers the verified record and cannot be added twice", async () => {
  const page = openPage();
  await page.loaded;
  await page.el("add").click();
  assert.equal(page.el("open").href, success.url);
  assert.equal(page.el("open").style.display, "inline");
  assert.match(page.el("status").textContent, /verified in Odoo/);
  assert.equal(page.el("status").className, "");
  assert.equal(page.el("add").disabled, true);
  await page.el("add").click();
  assert.equal(page.sentMessages.filter((message) => message.action === "importOpportunity").length, 1);
});

test("Settings sends the settings action and Close closes only the import window", async () => {
  const page = openPage();
  await page.loaded;
  await page.el("settings").click();
  assert.deepEqual(page.sentMessages.at(-1), { action: "openSettings" });
  await page.el("close").click();
  assert.equal(page.closeCalls(), 1);
});

test("preparation progress updates only its active request and late progress is ignored", async () => {
  let finish;
  const page = openPage(() => new Promise((resolve) => { finish = resolve; }));
  await settle();
  const requestId = page.sentMessages[0].requestId;
  const initial = page.el("status").textContent;
  await page.browser.runtime.onMessage.fire({ action: "importProgress", requestId: "other-window", label: "Wrong window" });
  assert.equal(page.el("status").textContent, initial);
  const label = '<img src=x onerror="alert(1)"> Checking for an existing import';
  await page.browser.runtime.onMessage.fire({ action: "importProgress", requestId, label });
  assert.equal(page.el("status").textContent, label);
  assert.equal(page.el("status").children.length, 0);
  assert.equal(page.el("check").disabled, true);
  assert.equal(page.el("add").disabled, true);
  finish(preview);
  await page.loaded;
  const complete = page.el("status").textContent;
  await page.browser.runtime.onMessage.fire({ action: "importProgress", requestId, label: "Late old progress" });
  assert.equal(page.el("status").textContent, complete);
});

test("each request uses a fresh UUID when the crypto API is available", async () => {
  let number = 0;
  const page = openPage(undefined, { crypto: { randomUUID: () => "opaque-request-" + ++number } });
  await page.loaded;
  await page.el("add").click();
  assert.deepEqual(page.sentMessages.map((message) => message.requestId), ["opaque-request-1", "opaque-request-2"]);
});

test("commit progress ignores a stale preview request and renders only timing fields after completion", async () => {
  let finish;
  const page = openDebugPage((message) => message.action === "prepareImport"
    ? { ...preview, diagnostic: { elapsedMs: 12 } }
    : new Promise((resolve) => { finish = resolve; }));
  await page.loaded;
  const previewId = page.sentMessages[0].requestId;
  assert.equal(page.el("diagnostics").hidden, false);
  const importing = page.el("add").click();
  await settle();
  const requestId = page.sentMessages.at(-1).requestId;
  assert.notEqual(requestId, previewId);
  assert.equal(page.el("diagnostics").hidden, false);
  assert.match(page.el("timingDetails").textContent, /Operation in progress/);
  await page.browser.runtime.onMessage.fire({ action: "importProgress", requestId, label: "Uploading attachments..." });
  assert.equal(page.el("status").textContent, "Uploading attachments...");
  await page.browser.runtime.onMessage.fire({ action: "importProgress", requestId: previewId, label: "Stale lookup progress" });
  assert.equal(page.el("status").textContent, "Uploading attachments...");
  finish({ ...success, diagnostic: {
    elapsedMs: 123456,
    steps: [{ label: "Create opportunity", durationMs: 50, ok: true }, { label: "Upload attachments", durationMs: 1500, ok: false }],
    requestTimings: [{ route: "crm.lead/create", durationMs: 50, ok: true }, { route: "https://example.com/?secret=hidden", durationMs: 1500, ok: false }],
    apikey: "do-not-display-this-key", messageId: "private-message-id", emailBody: "private-email-body",
  } });
  await importing;
  assert.equal(page.el("diagnostics").hidden, false);
  assert.equal(page.el("debugPanel").hidden, true);
  const timings = page.el("timingDetails").textContent;
  assert.match(timings, /Elapsed: 2 min 3 s/);
  assert.match(timings, /Create opportunity: 50 ms/);
  assert.match(timings, /Upload attachments: 1\.5 s \(failed\)/);
  assert.match(timings, /crm\.lead\/create: 50 ms/);
  assert.match(timings, /Odoo request: 1\.5 s \(failed\)/);
  assert.ok(!/secret=|do-not-display|private-message-id|private-email-body/.test(timings));
  const complete = page.el("status").textContent;
  await page.browser.runtime.onMessage.fire({ action: "importProgress", requestId, label: "Late upload progress" });
  assert.equal(page.el("status").textContent, complete);
});

test("preparation failures retain timing diagnostics and restore Recheck", async () => {
  const page = openDebugPage(() => ({ ok: false, error: "Lookup timed out", diagnostic: {
    elapsedMs: 30000, steps: [{ label: "Check existing email", durationMs: 29980, ok: false }],
    requestTimings: [{ route: "mail.message/search_read", durationMs: 29980, ok: false }],
  } }));
  await page.loaded;
  assert.equal(page.el("diagnostics").hidden, false);
  assert.match(page.el("timingDetails").textContent, /Elapsed: 30\.0 s/);
  assert.match(page.el("timingDetails").textContent, /mail\.message\/search_read: 30\.0 s \(failed\)/);
  assert.equal(page.el("status").textContent, "Lookup timed out");
  assert.equal(page.el("add").disabled, true);
  assert.equal(page.el("check").disabled, false);
});

test("commit failures display elapsed steps and leave the recovery controls available", async () => {
  const page = openDebugPage((message) => message.action === "prepareImport" ? preview : { ok: false, error: "Attachment upload timed out", diagnostic: {
    elapsedMs: 32500, steps: [{ label: "Upload attachments", durationMs: 30000, ok: false }],
    requestTimings: [{ route: "ir.attachment/create", durationMs: 30000, ok: false }],
  } });
  await page.loaded;
  await page.el("add").click();
  assert.equal(page.el("diagnostics").hidden, false);
  assert.match(page.el("timingDetails").textContent, /Elapsed: 32\.5 s/);
  assert.match(page.el("timingDetails").textContent, /Upload attachments: 30\.0 s \(failed\)/);
  assert.equal(page.el("check").disabled, false);
  assert.equal(page.el("title").disabled, false);
  assert.equal(page.el("add").disabled, true);
  assert.match(page.el("status").textContent, /Recheck status/);
});

test("deleted opportunity offers explicit reimport and successful replacement disables another click",async()=>{
 let imports=0;
 const page=openPage(message=>{
  if(message.action==='prepareImport')return preview;
  if(++imports===1)return {ok:false,canReimportDeleted:true,error:'The previous opportunity is no longer available.'};
  return success;
 });
 await page.loaded;
 await page.el('add').click();
 assert.equal(page.el('add').textContent,'Re-import as new opportunity');
 assert.equal(page.el('add').disabled,false);
 assert.equal(page.el('open').style.display,'none');
 await page.el('add').click();
 assert.equal(page.sentMessages.at(-1).reimportDeleted,true);
 assert.equal(page.el('add').disabled,true);
 assert.equal(page.el('open').href,success.url);
});

test("existing mode checks the URL and binds submission to its reviewed target",async()=>{
 const target={model:'sale.order',id:703,kind:'Quotation',name:'S00703',customer:'Example customer',state:'draft'};
 const page=openPage(message=>message.action==='prepareImport'?preview:message.action==='checkRecordTarget'?{ok:true,target}:{ok:true,status:'attached',target,url:'https://test.odoo.com/odoo/sale.order/703'});
 await page.loaded;
 page.el('mode').value='existing';await page.el('mode').dispatch('change');
 assert.equal(page.sentMessages.filter(message => message.action === "prepareImport").at(-1).mode,'existing');assert.equal(page.el('add').disabled,true);
 assert.equal(page.el('owner').hidden,true);assert.equal(page.el('title').readOnly,true);
 page.el('targetUrl').value='https://test.odoo.com/odoo/sales/703';
 await page.el('checkTarget').click();
 assert.equal(page.el('targetName').textContent,'S00703');assert.equal(page.el('targetCustomer').textContent,'Example customer');
 assert.equal(page.el('add').disabled,false);
 page.el('targetUrl').value='https://test.odoo.com/odoo/sales/704';await page.el('targetUrl').dispatch('input');
 assert.equal(page.el('add').disabled,true);assert.equal(page.el('targetPreview').hidden,true);
 page.el('targetUrl').value='https://test.odoo.com/odoo/sales/703';await page.el('checkTarget').click();
 await page.el('add').click();
 assert.equal(page.sentMessages.at(-1).targetUrl,'https://test.odoo.com/odoo/sales/703');
 assert.match(page.el('status').textContent,/selected record/);assert.equal(page.el('add').disabled,true);
});
test("failed target lookup never enables attach and labels remain plain text",async()=>{
 let valid=false;const markup='<img src=x onerror=alert(1)>';
 const page=openPage(m=>m.action==='prepareImport'?preview:valid?{ok:true,target:{kind:'Quotation',name:markup,customer:markup,state:'draft'}}:{ok:false,error:'No access'});
 await page.loaded;page.el('mode').value='existing';await page.el('mode').dispatch('change');
 page.el('targetUrl').value='https://test.odoo.com/odoo/sales/703';await page.el('checkTarget').click();
 assert.equal(page.el('add').disabled,true);assert.match(page.el('status').textContent,/No access/);
 valid=true;await page.el('checkTarget').click();
 assert.equal(page.el('targetCustomer').textContent,markup);assert.equal(page.el('targetCustomer').children.length,0);
});

test("existing-record result names the quotation and refuses an unrelated result link",async()=>{
 const target={model:'sale.order',id:703,kind:'Quotation',name:'S00703',url:'https://test.odoo.com/odoo/sale.order/703'};
 for(const wrong of [false,true]){
  const page=openPage(m=>m.action==='prepareImport'?preview:m.action==='checkRecordTarget'?{ok:true,target}:
   wrong?{ok:true,status:'existing_elsewhere',url:'https://test.odoo.com/odoo/crm.lead/602'}:{ok:true,status:'attached',target,url:target.url});
  await page.loaded;page.el('mode').value='existing';await page.el('mode').dispatch('change');
  page.el('targetUrl').value='https://test.odoo.com/odoo/sales/703';await page.el('checkTarget').click();await page.el('add').click();
  if(wrong){assert.match(page.el('status').textContent,/could not be verified/);assert.equal(page.el('open').style.display,'none');}
  else{
   assert.match(page.el('status').textContent,/Quotation: S00703/);assert.equal(page.el('open').href,target.url);
   page.el('targetUrl').value='https://test.odoo.com/odoo/sales/704';await page.el('targetUrl').dispatch('input');
   assert.equal(page.el('open').style.display,'none');assert.equal(page.el('add').disabled,true);
  }
 }
});

test("a deleted chatter message offers explicit reattachment to the checked record",async()=>{
 const target={model:'sale.order',id:703,kind:'Quotation',name:'S00703'};let attempts=0;
 const page=openPage(m=>m.action==='prepareImport'?preview:m.action==='checkRecordTarget'?{ok:true,target}:++attempts===1?
  {ok:false,canReattachDeleted:true,error:'The earlier email was deleted from Quotation: S00703.'}:
  {ok:true,status:'attached',target,url:'https://test.odoo.com/odoo/sale.order/703'});
 await page.loaded;page.el('mode').value='existing';await page.el('mode').dispatch('change');
 page.el('targetUrl').value='https://test.odoo.com/odoo/sales/703';await page.el('checkTarget').click();await page.el('add').click();
 assert.equal(page.el('add').disabled,false);assert.equal(page.el('add').textContent,'Attach again to this record');
 await page.el('add').click();assert.equal(page.sentMessages.at(-1).reattachDeleted,true);
 assert.equal(page.sentMessages.at(-1).reimportDeleted,undefined);assert.match(page.el('status').textContent,/Quotation: S00703/);
});

test("purchase and generic previews use the server's vendor or contact label",async()=>{
 for(const target of [
  {model:'purchase.order',id:187,kind:'Purchase order',name:'P00187',partnerLabel:'Vendor',customer:'Example vendor'},
  {model:'project.task',id:187,kind:'Task',name:'Task 187',partnerLabel:'Contact',customer:'Example contact'},
 ]){
  const page=openPage(m=>m.action==='prepareImport'?preview:{ok:true,target});
  await page.loaded;page.el('mode').value='existing';await page.el('mode').dispatch('change');
  page.el('targetUrl').value='https://test.odoo.com/odoo/'+target.model+'/187';await page.el('checkTarget').click();
  assert.equal(page.el('targetPartnerLabel').textContent,target.partnerLabel);
  assert.equal(page.el('targetCustomer').textContent,target.customer);assert.equal(page.el('targetName').textContent,target.name);
 }
});

const attachmentInput = (page, index) => page.el("files").children[index].children[0].children[0];
test("bulk choices update totals and persist the draft without changing the global default", async () => {
  const page = openPage(m => m.action === "prepareImport" ? {...preview, attachments:[...preview.attachments, {name:"logo.png",size:100,inline:true}]} : {ok:true});
  await page.loaded;
  assert.equal(page.el("attachmentSummary").textContent, "3 of 3 selected · 4 KiB");
  assert.equal(page.el("excludeInlineAttachments").hidden, false);
  assert.match(page.el("files").children[2].textContent, /Inline image/);
  await page.el("excludeInlineAttachments").click();
  assert.deepEqual(page.sentMessages.at(-1).selectedAttachments, [0,1]);
  await page.el("selectNoAttachments").click();
  assert.equal(page.el("attachmentSummary").textContent, "0 of 3 selected · 0 B");
  assert.deepEqual(page.sentMessages.at(-1).selectedAttachments, []);
  assert.equal(page.storage.removeAttachments, undefined);
  await page.el("selectAllAttachments").click();
  assert.deepEqual(page.sentMessages.at(-1).checkedAttachments, [0,1,2]);
});
test("Remove attachments is visible in the summary and does not erase individual checks", async () => {
  const page = openPage(); await page.loaded;
  attachmentInput(page,0).checked = false;await attachmentInput(page,0).dispatch("change");
  page.el("removeAttachments").checked = true;await page.el("removeAttachments").dispatch("change");
  assert.equal(page.el("attachmentNotice").hidden, false);
  assert.equal(page.el("attachmentSummary").textContent, "0 of 2 selected · 0 B");
  assert.equal(page.el("selectAllAttachments").disabled, true);
  assert.deepEqual(page.sentMessages.at(-1).checkedAttachments, [1]);
  page.el("removeAttachments").checked = false;await page.el("removeAttachments").dispatch("change");
  assert.equal(page.el("attachmentSummary").textContent, "1 of 2 selected · 900 B");
});
test("reopened retries restore and lock the exact selection over the global preference", async () => {
  const page = openPage(m => m.action === "prepareImport" ? {...preview, selectedAttachments:[1], checkedAttachments:[1], removeAttachments:false, selectionLocked:true, recoverable:true} : success, {}, {removeAttachments:true});
  await page.loaded;
  assert.equal(attachmentInput(page,0).checked, false);
  assert.equal(attachmentInput(page,1).checked, true);
  assert.equal(attachmentInput(page,1).disabled, true);
  assert.equal(page.el("removeAttachments").checked, false);
  assert.equal(page.el("removeAttachments").disabled, true);
  assert.equal(page.el("selectNoAttachments").disabled, true);
  assert.match(page.el("selectionNotice").textContent, /locked/);
  await page.el("add").click();
  assert.deepEqual(page.sentMessages.at(-1).selectedAttachments, [1]);
});
test("reopening a pending record attachment restores its mode and URL for a fresh check", async () => {
  const targetUrl = "https://test.odoo.com/odoo/sale.order/703";
  const page = openPage(m => ({...preview, selectionMode:"existing", targetUrl, selectedAttachments:[1], selectionLocked:true}));
  await page.loaded;
  assert.equal(page.el("mode").value, "existing");
  assert.equal(page.el("targetUrl").value, targetUrl);
  assert.equal(page.el("add").disabled, true);
  const preparations = page.sentMessages.filter(message => message.action === "prepareImport");
  assert.equal(preparations.length, 2);
  assert.equal(preparations.at(-1).mode, "existing");
});
test("recent destinations are checked again before enabling attach", async () => {
  const target = {model:"sale.order",id:703,kind:"Quotation",name:"S00703",url:"https://test.odoo.com/odoo/sale.order/703"};
  const page = openPage(m => m.action === "prepareImport" ? {...preview,recentTargets:[target]} : m.action === "checkRecordTarget" ? {ok:true,target:{...target,name:"S00703 updated"}} : success);
  await page.loaded;page.el("mode").value = "existing";await page.el("mode").dispatch("change");
  assert.equal(page.el("add").disabled, true);
  page.el("recentTargets").value = "0";await page.el("recentTargets").dispatch("change");
  assert.equal(page.sentMessages.at(-1).action, "checkRecordTarget");
  assert.equal(page.sentMessages.at(-1).url, target.url);
  assert.equal(page.el("targetName").textContent, "S00703 updated");
  assert.equal(page.el("add").disabled, false);
  assert.equal(page.sentMessages.some(m => m.action === "importOpportunity"), false);
});
test("history labels are plain text, unsafe links are omitted, and clearing retains recents", async () => {
  const markup = '<img src=x onerror=alert(1)>';
  const target = {model:"sale.order",id:7,kind:"Quotation",name:markup,url:"https://test.odoo.com/odoo/sale.order/7"};
  const history = [{subject:markup,destination:markup,outcome:"Imported",at:"2026-12-08T20:00:00Z",url:target.url}, {subject:"Unsafe link",outcome:"Needs review",url:"javascript:alert(1)"}];
  const page = openPage(m => m.action === "prepareImport" ? {...preview,recentTargets:[target,{...target,url:"https://other.example/odoo/7"}],history} : {ok:true,history:[],recentTargets:[target]});
  await page.loaded;
  assert.equal(page.el("recentTargets").children.length, 2);
  assert.equal(page.el("historyList").children[0].children[0].textContent, markup);
  assert.equal(page.el("historyList").children[0].children[0].children.length, 0);
  assert.equal(page.el("historyList").children[0].children.at(-1).href, target.url);
  assert.equal(page.el("historyList").children[1].children.some(el => el.tagName === "A"), false);
  await page.el("clearHistory").click();
  assert.equal(page.el("historyList").children.length, 0);
  assert.equal(page.el("historyEmpty").hidden, false);
  assert.equal(page.el("recentTargetsSection").hidden, false);
});
test("an in-flight draft save completes before importing its latest selection", async () => {
  let finishSave;
  const page = openPage(m => m.action === "prepareImport" ? preview : m.action === "saveAttachmentSelection" ? new Promise(resolve => {finishSave=resolve;}) : success);
  await page.loaded;
  attachmentInput(page,0).checked = false;
  const saving = attachmentInput(page,0).dispatch("change");await settle();
  const importing = page.el("add").click();await settle();
  assert.equal(page.sentMessages.some(m => m.action === "importOpportunity"), false);
  finishSave({ok:true});await saving;await importing;
  assert.deepEqual(page.sentMessages.at(-1).selectedAttachments, [1]);
});
test("a lost import response locks choices until rechecking returns the saved state", async () => {
  let imported = false;
  const page = openPage(m => {
    if (m.action === "prepareImport") return {...preview, selectedAttachments:imported ? [1] : null, selectionLocked:imported};
    if (m.action === "importOpportunity") { imported = true;throw new Error("Response lost"); }
    return {ok:true};
  });
  await page.loaded;
  attachmentInput(page,0).checked = false;
  await page.el("add").click();
  assert.equal(page.el("removeAttachments").disabled, true);
  assert.equal(attachmentInput(page,1).disabled, true);
  assert.match(page.el("selectionNotice").textContent, /outcome is unknown/);
  await page.el("check").click();
  assert.equal(attachmentInput(page,0).checked, false);
  assert.equal(attachmentInput(page,1).checked, true);
  assert.equal(page.el("selectAllAttachments").disabled, true);
});
test("only checked attachments are sent and rechecking retains the selection", async () => {
  const page = openPage(); await page.loaded;
  attachmentInput(page, 0).checked = false;
  await page.el("check").click();
  assert.equal(attachmentInput(page, 0).checked, false);
  await page.el("add").click();
  assert.deepEqual(page.sentMessages.at(-1).selectedAttachments, [1]);
});
test("Remove attachments persists and overrides individual selections", async () => {
  const page = openPage(undefined, {}, {removeAttachments:true}); await page.loaded;
  assert.equal(page.el("removeAttachments").checked, true);
  assert.equal(attachmentInput(page, 0).disabled, true);
  await page.el("add").click();
  assert.deepEqual(page.sentMessages.at(-1).selectedAttachments, []);
  page.el("removeAttachments").checked = false;
  await page.el("removeAttachments").dispatch("change");
  assert.equal((await page.browser.storage.local.get("removeAttachments")).removeAttachments, false);
});
