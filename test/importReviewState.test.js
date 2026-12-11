import { test } from "node:test";
import assert from "node:assert/strict";
import { createImportReviewState, emailSignature } from "../lib/importReviewState.js";
import { createFakeBrowser } from "./helpers/fakeBrowser.js";

const email = {messageId:"customer-1@example.invalid",subject:"Quote",from:"Client",html:"Body",attachments:[{name:"a",size:1,type:"text/plain",base64:"YQ=="},{name:"b",size:1,type:"text/plain",base64:"Yg=="}]};
async function session(scope="account-one",message=email,extra={}) {return {scope,email:message,signature:await emailSignature(message),mode:"new",...extra};}
const choice = {selectedAttachments:[1],checkedAttachments:[1],removeAttachments:false};
test("draft selection restores after reopening and is isolated by account and message",async () => {
  const fake=createFakeBrowser(), store=createImportReviewState(fake.browser.storage.local), s=await session();
  await store.save(s,choice);
  const reopened=await createImportReviewState(fake.browser.storage.local).view(await session());
  assert.deepEqual(reopened.selectedAttachments,[1]);assert.equal(reopened.selectionLocked,false);
  assert.equal((await store.view(await session("other"))).selectedAttachments,null);
  assert.equal((await store.view(await session("account-one",{...email,messageId:"other"}))).selectedAttachments,null);
  assert.equal((await store.view(await session("account-one",{...email,attachments:[{...email.attachments[0],base64:"Yw=="},email.attachments[1]]}))).selectedAttachments,null);
});
test("unfinished attempts lock exact selection, destination and content across restarts",async () => {
  const fake=createFakeBrowser(), store=createImportReviewState(fake.browser.storage.local), s=await session();
  await store.begin(s,choice);
  const restarted=createImportReviewState(fake.browser.storage.local);
  assert.equal((await restarted.view(s)).selectionLocked,true);
  await assert.rejects(restarted.save(s,{...choice,selectedAttachments:[0],checkedAttachments:[0]}),/locked/);
  await assert.rejects(restarted.begin({...s,mode:"existing",target:{model:"sale.order",id:1}},choice),/Restore the destination/);
  await assert.rejects(restarted.checkTarget({...s,mode:"existing",target:{model:"sale.order",id:1}}),/another destination/);
  await assert.rejects(restarted.view(await session("account-one",{...email,html:"Changed body"})),/content changed/);
  await restarted.finish(s,{keepLocked:true});
  assert.equal((await restarted.view(s)).selectionLocked,true);
  await restarted.finish(s);
  assert.equal((await restarted.view(s)).selectionLocked,false);
});
test("Remove attachments preserves raw checks while locking the effective empty set",async () => {
  const fake=createFakeBrowser(), store=createImportReviewState(fake.browser.storage.local), s=await session();
  const remove={selectedAttachments:[],checkedAttachments:[0,1],removeAttachments:true};
  await store.begin(s,remove);
  const saved=await store.view(s);assert.deepEqual(saved.selectedAttachments,[]);assert.deepEqual(saved.checkedAttachments,[0,1]);assert.equal(saved.removeAttachments,true);
  await assert.rejects(store.save(s,{selectedAttachments:[0],checkedAttachments:[1]}),/choices changed/);
});
test("history and recent destinations are bounded, scoped, and omit payloads and errors",async () => {
  const fake=createFakeBrowser(), store=createImportReviewState(fake.browser.storage.local), s=await session();
  for (let i=1;i<=55;i++) await store.finish(s,{outcome:"Imported",target:{model:"sale.order",id:i,kind:"Sales order",name:`S${i}`},url:`https://test.invalid/odoo/sale.order/${i}`});
  await store.finish(s,{outcome:"Needs review",target:{model:"sale.order",id:999,kind:"Sales order",name:"Uncertain"}});
  let view=await store.view(s);assert.equal(view.history.length,50);assert.equal(view.recentTargets.length,10);assert.equal(view.recentTargets[0].id,55);
  assert.equal((await store.view(await session("other"))).history.length,0);
  const saved=JSON.stringify(fake.storage);assert.ok(!saved.includes("YQ=="));assert.ok(!saved.includes("Body"));
  view=await store.clearHistory(s);assert.equal(view.history.length,0);assert.equal(view.recentTargets.length,10);
});
