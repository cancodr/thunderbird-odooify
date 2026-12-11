import { test } from "node:test";
import assert from "node:assert/strict";
import { createMessageLinkStore } from "../lib/messageLinks.js";
import { accountScope } from "../lib/crmConfig.js";

const cfg = {url:"https://test.odoo.com", db:"test", apikey:"secret-key"};
const uid = 12, mid = "customer-1@example.invalid";
const key = (parts, config=cfg, user=uid) => JSON.stringify([accountScope(config,user), ...parts]);
const link = (model,id) => `${cfg.url}/odoo/${model}/${id}`;
function fixture(initial={}) {
  const data = structuredClone(initial);
  const storage = {async get(keys) {return Object.fromEntries((Array.isArray(keys)?keys:[keys]).map(key => [key,structuredClone(data[key])]));},
    async set(value) {Object.assign(data,structuredClone(value));}};
  return {data, storage, store:createMessageLinkStore(storage)};
}

test("completed new, legacy existing and multiple destination journals restore links", async () => {
  const journal = {
    [key([mid])]:{complete:true,leadId:10},
    [key([`<${mid}>`,"sale.order",20])]:{complete:true,kind:"existing",targetModel:"sale.order",leadId:20},
    [key([mid,"account.move",30])]:{complete:true,kind:"existing",targetModel:"account.move",leadId:30},
  };
  const f = fixture({elkorImportJournal:journal});
  assert.deepEqual((await f.store.list(cfg,uid,` <${mid}> `)).map(t => [t.model,t.id,t.url]),
    [["crm.lead",10,link("crm.lead",10)],["sale.order",20,link("sale.order",20)],["account.move",30,link("account.move",30)]]);
  const legacy = fixture({elkorImportJournal:{[key([mid])]:{complete:true,kind:"existing",targetModel:"purchase.order",leadId:40}}});
  assert.equal((await legacy.store.list(cfg,uid,mid))[0].model,"purchase.order");
});

test("links are isolated by original Message-ID, server, database and user", async () => {
  const f = fixture();
  await f.store.remember(cfg,uid,mid,{model:"sale.order",id:7,kind:"Quotation",name:"S00007",thunderbirdMessageId:100});
  const reopened = createMessageLinkStore(f.storage);
  assert.equal((await reopened.list(cfg,uid,`<${mid}>`))[0].name,"S00007");
  for (const [config,user,id] of [[cfg,uid,"other@example.invalid"],[{...cfg,url:"https://other.odoo.com"},uid,mid],[{...cfg,db:"other"},uid,mid],[cfg,uid+1,mid]]) {
    assert.deepEqual(await reopened.list(config,user,id),[]);
  }
  // A moved email may have a different Thunderbird ID. The original header ID is the only email key.
  await reopened.remember(cfg,uid,mid,{model:"sale.order",id:7,name:"S00007",thunderbirdMessageId:999});
  assert.equal((await reopened.list(cfg,uid,mid)).length,1);
  const saved = JSON.stringify(f.data);
  assert.ok(!saved.includes("secret-key"));assert.ok(!saved.includes("thunderbirdMessageId"));
});

test("incomplete, malformed, mismatched and cross-account journal entries never mark success", async () => {
  const f = fixture({elkorImportJournal:{
    [key([mid])]:{complete:false,leadId:1},
    [key([mid,"sale.order",2])]:{complete:"true",kind:"existing",targetModel:"sale.order",leadId:2},
    [key([mid,"sale.order",3])]:{complete:true,kind:"existing",targetModel:"account.move",leadId:3},
    [key([mid,"sale.order",4])]:{complete:true,kind:"existing",targetModel:"sale.order",leadId:5},
    [key([mid,"sale.order",6])]:null,
    [key([mid,"sale.order",7],cfg,99)]:{complete:true,kind:"existing",targetModel:"sale.order",leadId:7},
    "not-json":{complete:true,leadId:8},
    [key([mid,"crm.lead",9,"extra"])]:{complete:true,leadId:9},
  }});
  assert.deepEqual(await f.store.list(cfg,uid,mid),[]);
  assert.deepEqual(await fixture({elkorImportJournal:[],odooifyMessageLinks:"invalid"}).store.list(cfg,uid,mid),[]);
});

test("stored URLs are rebuilt for the configured server and invalid models or IDs are skipped", async () => {
  const f = fixture({odooifyMessageLinks:{[key([mid])]:[
    {model:"sale.order",id:7,name:"S00007",url:"javascript:alert(1)"},
    {model:"sale.order/../../evil",id:8,url:"https://attacker.invalid"},
    {model:"sale.order",id:0}, {model:"sale.order",id:"9"}, {model:"sale.order",id:Number.MAX_SAFE_INTEGER+1},
    null,
  ]},elkorImportJournal:{[key([mid,"javascript:evil",2])]:{complete:true,kind:"existing",targetModel:"javascript:evil",leadId:2}}});
  assert.deepEqual((await f.store.list(cfg,uid,mid)).map(t => t.url),[link("sale.order",7)]);
  await assert.rejects(f.store.remember(cfg,uid,mid,{model:"sale.order/evil",id:2}),/valid confirmed/);
  await assert.rejects(f.store.remember(cfg,uid,"",{model:"sale.order",id:2}),/Message-ID/);
  assert.deepEqual(await f.store.list(cfg,uid,42),[]);
});

test("confirmed duplicate results can be remembered without a journal and retain friendly labels", async () => {
  const f = fixture({elkorImportJournal:{[key([mid])]:{complete:true,leadId:7}}});
  await f.store.remember(cfg,uid,mid,{model:"crm.lead",id:7,kind:"Opportunity",name:"Project quote",url:"https://attacker.invalid",body:"Do not save"});
  await f.store.remember(cfg,uid,mid,{model:"sale.order",id:8,kind:"Quotation",name:"S00008"});
  await f.store.remember(cfg,uid,`<${mid}>`,{model:"sale.order",id:8,kind:"Sales order",name:"S00008 confirmed"});
  const links = await createMessageLinkStore(f.storage).list(cfg,uid,mid);
  assert.deepEqual(links.map(t => [t.model,t.id,t.kind,t.name]),[["crm.lead",7,"Opportunity","Project quote"],["sale.order",8,"Sales order","S00008 confirmed"]]);
  assert.ok(!JSON.stringify(f.data.odooifyMessageLinks).includes("Do not save"));
  assert.ok(!JSON.stringify(f.data.odooifyMessageLinks).includes("attacker"));
});

test("simultaneous remembered destinations cannot overwrite one another", async () => {
  const f = fixture();
  await Promise.all(Array.from({length:12},(_,i) => f.store.remember(cfg,uid,mid,{model:"sale.order",id:i+1,name:`S${i+1}`})));
  assert.deepEqual((await f.store.list(cfg,uid,mid)).map(t => t.id),Array.from({length:12},(_,i) => i+1));
});
