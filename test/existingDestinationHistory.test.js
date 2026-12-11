// GPL-2.0. Destination-scoped history and deletion recovery regressions, 2026-12-08.
import {test} from "node:test";
import assert from "node:assert/strict";
import {createOpportunityImporter} from "../lib/opportunityImport.js";
import {accountScope} from "../lib/crmConfig.js";

const cfg={url:"https://test.odoo.com",db:"test",apikey:"test-only"};
const uid=12;
const email={messageId:"reused-request@example.invalid",subject:"A received email",from:"Sender <sender@example.invalid>",date:"2026-12-08 14:00:00",to:"sales@example.invalid",cc:"",html:"<p>Hello</p>",attachments:[]};
const target={model:"sale.order",id:703,name:"S00703",partnerId:7};
const oldKey=JSON.stringify([accountScope(cfg,uid),email.messageId]);
const targetKey=(model=target.model,id=target.id,who=uid)=>JSON.stringify([accountScope(cfg,who),email.messageId,model,id]);
const knownPlan=(model=target.model,id=target.id)=>({kind:"existing",targetModel:model,leadId:id,reference:"previous import reference",attachmentIds:[],odooMessageId:301,complete:true,attemptedPost:true});
const oldCrmPlan=()=>({leadId:602,reference:"old opportunity reference",attachmentIds:[],odooMessageId:250,complete:true,attemptedPost:true,destination:{uid,teamId:1,stageId:2}});

function fixture(initial={}){
 const journal=structuredClone(initial),requests=[],lookups=[],messages=[];
 let nextMessage=400,postHook,readHook,lookupHook,missingTarget=false;
 const storage={async get(key){return {[key]:key==="elkorImportJournal"?structuredClone(journal):undefined};},async set(value){
  if(value.elkorImportJournal){for(const key of Object.keys(journal))delete journal[key];Object.assign(journal,structuredClone(value.elkorImportJournal));}
 }};
 const call=async(c,route,args)=>{
  requests.push({route,args:structuredClone(args)});
  if(readHook){const override=await readHook(route,args);if(override!==undefined)return override;}
  const model=route.slice(0,route.lastIndexOf("/"));
  if(["sale.order/read","account.move/read","stock.picking/read","crm.lead/read"].includes(route)){
   if(missingTarget)return [];
   return [{id:args.ids[0],name:model==="sale.order"?"S00703":"DOC703",partner_id:[7,"Example customer"],state:"draft",move_type:"out_invoice",picking_type_code:"outgoing",type:"opportunity",active:true}];
  }
  if(route==="mail.message/read")return structuredClone(messages.filter(m=>args.ids.includes(m.id)));
  if(route.endsWith("/message_post")){
   const commit=()=>{const id=nextMessage++;messages.push({...structuredClone(args),id,model,res_id:args.ids[0]});return [id];};
   return postHook?postHook(commit):commit();
  }
  throw new Error("Unexpected API call "+route);
 };
 const lookupTarget=async(c,id,selected)=>{
  lookups.push({id,selected:structuredClone(selected)});
  if(lookupHook)return lookupHook();
  const message=messages.find(m=>m.message_id===`<${id}>`&&m.model===selected.model&&m.res_id===selected.id);
  return message?{status:"found",model:message.model,resId:message.res_id,odooMessageId:message.id}:{status:"not_found"};
 };
 const importer=createOpportunityImporter({storage,call,lookupTarget,lookup:async()=>{throw new Error("Existing-record attachment must not use the global duplicate lookup");}});
 const seedMessage=(model,id,messageId=301)=>messages.push({id:messageId,model,res_id:id,message_id:`<${email.messageId}>`,message_type:"email",attachment_ids:[]});
 return {importer,journal,requests,messages,lookups,seedMessage,run:(selected=target,options={})=>importer.attach(cfg,uid,email,selected,options),
  setPost:fn=>postHook=fn,setRead:fn=>readHook=fn,setLookup:fn=>lookupHook=fn,setMissing:()=>missingTarget=true};
}
const posts=f=>f.requests.filter(r=>r.route.endsWith("/message_post"));
function assertSelected(result){assert.equal(result.model,target.model);assert.equal(result.resId,target.id);assert.equal(result.url,cfg.url+"/odoo/sale.order/703");}

test("a completed earlier CRM import, alive or deleted, does not redirect attachment from the selected quotation",async()=>{
 for(const alive of [true,false]){
  const previous=oldCrmPlan();const f=fixture({[oldKey]:previous});
  if(alive)f.seedMessage("crm.lead",602,250);
  const result=await f.run();assertSelected(result);assert.equal(result.status,"attached");
  assert.deepEqual(f.journal[oldKey],previous);assert.equal(f.journal[targetKey()].complete,true);
  assert.deepEqual(posts(f).map(r=>[r.route,r.args.ids]),[["sale.order/message_post",[703]]]);
  assert.equal(f.requests.some(r=>r.route.startsWith("crm.lead/")),false);
  assert.deepEqual(f.lookups,[]);
 }
});

test("a matching email on another record does not satisfy the selected quotation lookup",async()=>{
 const f=fixture();f.seedMessage("stock.picking",9,800);assertSelected(await f.run());
 assert.equal(posts(f).length,1);assert.equal(f.messages.length,2);
 assert.equal(f.messages[1].model,"sale.order");assert.equal(f.messages[1].res_id,703);
 assert.equal(f.lookups.length,0);
});

test("a fresh deliberate attachment does not search server history even when an unjournaled target copy exists",async()=>{
 const f=fixture();f.seedMessage("sale.order",703,800);assertSelected(await f.run());
 assert.equal(posts(f).length,1);assert.equal(f.messages.length,2);assert.equal(f.lookups.length,0);
});

test("same quotation repetition is idempotent and verifies a known posted ID without another lookup",async()=>{
 const f=fixture();assertSelected(await f.run());const count=f.lookups.length;
 assertSelected(await f.run());assert.equal(posts(f).length,1);assert.equal(f.lookups.length,count);
});

test("same numeric ID in another allowed model has separate history and posts to that model",async()=>{
 const f=fixture();await f.run();const second={model:"account.move",id:703,name:"DOC703",partnerId:7};
 const result=await f.run(second);assert.equal(result.model,"account.move");assert.equal(result.resId,703);
 assert.deepEqual(posts(f).map(r=>r.route),["sale.order/message_post","account.move/message_post"]);
 assert.equal(f.journal[targetKey()].complete,true);assert.equal(f.journal[targetKey("account.move",703)].complete,true);
});

test("a legacy same-target existing-record journal migrates without posting the email twice",async()=>{
 const f=fixture({[oldKey]:knownPlan()});f.seedMessage("sale.order",703);
 assertSelected(await f.run());assert.equal(posts(f).length,0);assert.equal(f.lookups.length,0);
 assert.equal(f.journal[targetKey()].odooMessageId,301);assert.equal(f.journal[targetKey()].complete,true);
});

test("unfinished legacy or destination-scoped imports to another record cannot silently redirect",async()=>{
 for(const previous of [
  {[oldKey]:{...oldCrmPlan(),complete:false}},
  {[oldKey]:{...knownPlan("account.move"),complete:false}},
  {[targetKey("account.move",703)]:{...knownPlan("account.move"),complete:false}},
 ]){
  const f=fixture(previous);await assert.rejects(f.run(),/unfinished|uncertain|reconcile/i);
  assert.equal(posts(f).length,0);assert.equal(f.lookups.length,0);assert.deepEqual(f.journal,previous);
 }
});

test("an uncertain destination-scoped attachment cannot turn into new CRM opportunity creation",async()=>{
 const f=fixture();f.setPost(()=>{throw new Error("Response timed out");});
 await assert.rejects(f.run(),/timed out/);
 const before=structuredClone(f.journal);
 await assert.rejects(f.importer.run(cfg,{uid,team:{id:1},stage:{id:2}},email),/unfinished import/i);
 assert.deepEqual(f.journal,before);assert.equal(posts(f).length,1);assert.equal(f.lookups.length,0);
 assert.equal(f.requests.some(r=>r.route==="crm.lead/create"),false);
});

test("conflicting incomplete legacy and destination histories are preserved instead of silently migrated",async()=>{
 for(const [legacyComplete,targetComplete] of [[false,true],[true,false],[false,false]]){
  const legacy={...knownPlan(),complete:legacyComplete,odooMessageId:301};
  const scoped={...knownPlan(),complete:targetComplete,odooMessageId:302};
  const previous={[oldKey]:legacy,[targetKey()]:scoped};
  const f=fixture(previous);f.seedMessage("sale.order",703,301);f.seedMessage("sale.order",703,302);
  await assert.rejects(f.run(),/unfinished|uncertain|reconcile|conflict/i);
  assert.deepEqual(f.journal,previous);assert.equal(posts(f).length,0);assert.equal(f.lookups.length,0);
 }
});

test("uncertain same-target posts reconcile committed messages and never replay an absent outcome",async()=>{
 for(const committed of [true,false]){
  const f=fixture();let once=true;
  f.setPost(commit=>{if(once){once=false;if(committed)commit();throw new Error("Response timed out");}return commit();});
  await assert.rejects(f.run(),/timed out/);
  if(committed)assertSelected(await f.run());
  else await assert.rejects(f.run(target,{reattachDeleted:true}),error=>!error.canReattachDeleted&&/uncertain|blindly/i.test(error.message));
  assert.equal(posts(f).length,1);
 }
});

test("a deleted completed chatter email requires explicit reattachment to the same selected record",async()=>{
 const f=fixture({[targetKey()]:knownPlan()});
 await assert.rejects(f.run(),error=>error.canReattachDeleted===true);assert.equal(posts(f).length,0);
 const result=await f.run(target,{reattachDeleted:true});assertSelected(result);assert.equal(result.status,"attached");
 assert.equal(posts(f).length,1);assert.notEqual(f.journal[targetKey()].odooMessageId,301);assert.equal(f.journal[targetKey()].complete,true);
});

test("reattachment finds an already replaced target message instead of posting another copy",async()=>{
 const f=fixture({[targetKey()]:knownPlan()});f.seedMessage("sale.order",703,399);
 const result=await f.run(target,{reattachDeleted:true});assertSelected(result);assert.equal(posts(f).length,0);
 assert.equal(f.journal[targetKey()].odooMessageId,399);
});

test("permission, malformed readback and target lookup failures do not authorize deleted-email recovery",async()=>{
 for(const failure of ["access","malformed","lookup"]){
  const previous=knownPlan();const f=fixture({[targetKey()]:previous});
  if(failure==="access")f.setRead(route=>{if(route==="mail.message/read")throw new Error("Access denied");});
  if(failure==="malformed")f.setRead(route=>route==="mail.message/read"?[{id:301}]:undefined);
  if(failure==="lookup")f.setLookup(()=>{throw new Error("Target lookup failed");});
  await assert.rejects(f.run(target,{reattachDeleted:true}),error=>!error.canReattachDeleted);
  assert.equal(posts(f).length,0);assert.deepEqual(f.journal[targetKey()],previous);
 }
});

test("a deleted destination cannot trigger reattachment and an unrelated user's unfinished journal is isolated",async()=>{
 const f=fixture({[targetKey()]:knownPlan()});f.setMissing();
 await assert.rejects(f.run(target,{reattachDeleted:true}),error=>!error.canReattachDeleted&&/no longer available/i.test(error.message));
 assert.equal(posts(f).length,0);
 const unrelated=fixture({[targetKey("account.move",703,99)]:{...knownPlan("account.move"),complete:false}});
 assertSelected(await unrelated.run());assert.equal(posts(unrelated).length,1);
});
