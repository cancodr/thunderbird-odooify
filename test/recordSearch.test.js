// Read-only destination search contracts. Added 2026-12-11. GPL-2.0.
import { test } from "node:test";
import assert from "node:assert/strict";
import { getRecordSearchTypes, searchRecordTargets, recordSearchQuery } from "../lib/recordSearch.js";

const cfg = {url: "https://odoo.example.invalid", db: "test", apikey: "test-only"};
const info = (model, name = model) => ({model, name, is_mail_thread: true, transient: false});
const catalog = {types: [
  {model: "sale.order", label: "Sales", global: true},
  {model: "project.task", label: "Tasks", global: true},
  {model: "x_custom_record", label: "Custom requests", global: false},
], failures: []};

test("discovery includes custom persistent chatter models and labels only common types global", async () => {
  const requests = [];
  const result = await getRecordSearchTypes(cfg, async (c, route, args) => {
    requests.push({route,args});
    return [info("sale.order", "Sales order"), info("x_custom_record", "Custom request"), info("project.task", "Task")];
  });
  assert.equal(requests[0].route, "ir.model/search_read");
  assert.deepEqual(requests[0].args.domain, [["is_mail_thread","=",true],["transient","=",false]]);
  assert.equal(result.types.find(type => type.model === "sale.order").global, true);
  assert.equal(result.types.find(type => type.model === "x_custom_record").global, false);
  assert.equal(result.types.find(type => type.model === "x_custom_record").label, "Custom request");
  assert.deepEqual(result.failures, []);
});

test("denied metadata falls back visibly, while failed or malformed discovery remains an error", async () => {
  const fallback = await getRecordSearchTypes(cfg, async () => {throw Object.assign(new Error("Denied"), {status:403});});
  assert.equal(fallback.types.length, 8);assert.ok(fallback.types.every(type => type.global));
  assert.match(fallback.failures[0].message, /did not allow/);
  for (const status of [401,429,500]) await assert.rejects(getRecordSearchTypes(cfg, async () => {throw Object.assign(new Error("Server failed"),{status});}), /Server failed/);
  for (const value of [null, [info(undefined)], [info("bad/model")], [info("sale.order"), info("sale.order")], [{...info("project.task"),transient:true}], Array.from({length:1001}, (_,i) => info(`x_model_${i}`))]) await assert.rejects(getRecordSearchTypes(cfg, async () => value));
});

test("query bounds fail before any search and SQL wildcard characters are literal", async () => {
  for (const query of [undefined, "", "a", "x".repeat(121), "na\nme"]) assert.throws(() => recordSearchQuery(query));
  assert.equal(recordSearchQuery("  S00703  "), "S00703");
  let called = 0;
  await assert.rejects(searchRecordTargets(cfg,{query:"x",catalog},async () => {called++;return [];}));assert.equal(called,0);
  await searchRecordTargets(cfg,{query:"50%_\\",model:"sale.order",catalog},async(c,route,args) => {
    assert.equal(route,"sale.order/search_read");assert.deepEqual(args.domain,[["display_name","ilike","50\\%\\_\\\\"]]);assert.deepEqual(args.fields,["display_name"]);assert.equal(args.limit,31);return [];
  });
});

test("global search bounds each common type and excludes custom types until filtered", async () => {
  const routes = [];
  const result = await searchRecordTargets(cfg,{query:"quote",catalog}, async(c,route,args) => {
    routes.push(route);assert.equal(args.limit,7);
    return Array.from({length:7},(_,i) => ({id:i+1,display_name:`Quote ${i+1}`}));
  });
  assert.deepEqual(routes,["sale.order/search_read","project.task/search_read"]);
  assert.equal(result.results.length,12);assert.equal(result.truncated,true);
  assert.deepEqual(result.results[0], {model:"sale.order",id:1,name:"Quote 1",kind:"Sales",url:cfg.url+"/odoo/sale.order/1"});
  const custom = await searchRecordTargets(cfg,{query:"request",model:"x_custom_record",catalog},async(c,route,args) => {
    assert.equal(route,"x_custom_record/search_read");assert.equal(args.limit,31);return [{id:44,display_name:"Request 44"}];
  });
  assert.equal(custom.results[0].model,"x_custom_record");assert.equal(custom.truncated,false);
  let calls=0;await assert.rejects(searchRecordTargets(cfg,{query:"quote",model:"res.users",catalog},async()=>{calls++;return [];}),/not available/);assert.equal(calls,0);
});

test("global failures remain visible alongside results and failed reads never look like empty success", async () => {
  const result = await searchRecordTargets(cfg,{query:"quote",catalog},async(c,route) => {
    if(route === "sale.order/search_read") throw Object.assign(new Error("Access denied"),{status:403});
    return [{id:10,display_name:"Quote task"}];
  });
  assert.equal(result.results.length,1);assert.match(result.failures[0].message,/read access/);
  const failed = await searchRecordTargets(cfg,{query:"quote",catalog},async() => {throw Object.assign(new Error("Server failed"),{status:500});});
  assert.equal(failed.results.length,0);assert.equal(failed.failures.length,2);assert.match(failed.failures[0].message,/Server failed/);
  for (const error of [Object.assign(new Error("Expired"),{status:401}),Object.assign(new Error("Cooldown"),{status:429}),Object.assign(new Error("Timeout"),{name:"AbortError"})]) {
    let calls=0;await assert.rejects(searchRecordTargets(cfg,{query:"quote",catalog},async()=>{calls++;throw error;}));assert.equal(calls,1);
  }
});

test("malformed search rows cannot become destinations, including duplicates and phantom names", async () => {
  for (const rows of [null,[{id:1}],[{id:0,display_name:"Invalid"}],[{id:1,display_name:""}],[{id:1,display_name:"A"},{id:1,display_name:"B"}],Array.from({length:32},(_,i)=>({id:i+1,display_name:"Too many"}))]) {
    const result=await searchRecordTargets(cfg,{query:"quote",model:"sale.order",catalog},async()=>rows);
    assert.deepEqual(result.results,[]);assert.equal(result.failures.length,1);assert.match(result.failures[0].message,/invalid search/);
  }
});
