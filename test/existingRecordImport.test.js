// GPL-2.0. Explicit destination and uncertain-write regression tests, 2026-12-07.
import {test} from "node:test";
import assert from "node:assert/strict";
import {createOpportunityImporter,digestHex} from "../lib/opportunityImport.js";
const cfg={url:'https://test.odoo.com',db:'test',apikey:'test-only'};
const email={messageId:'existing-test@example.invalid',subject:'A received email',from:'Sender <sender@example.invalid>',date:'2026-12-07 14:00:00',to:'sales@example.invalid',cc:'',html:'<p>Hello</p>',attachments:[]};
function fixture(model='sale.order',attachments=[]){
 const business={id:703,name:'DOC703',partner_id:[7,'Customer'],state:'draft',type:'opportunity',active:true,move_type:'out_invoice',picking_type_code:'outgoing'};
 const data={};const requests=[];const files=[];const messages=[];let searches=0;let nextFile=100;let postHook;let attachmentHook;
 const storage={async get(k){return {[k]:structuredClone(data[k])};},async set(v){Object.assign(data,structuredClone(v));}};
 const call=async(c,route,args)=>{
  requests.push({route,args:structuredClone(args)});
  if(route==='ir.model/search_read')return [{id:45,model:'project.task',name:'Task',is_mail_thread:true,transient:false}];
  if(route==='project.task/fields_get')return {display_name:{type:'char'},partner_id:{type:'many2one',relation:'res.partner'},state:{type:'selection',selection:[['draft','New']]}};
  if(route==='project.task/search_read')return business.deleted?[]:[{...structuredClone(business),display_name:business.name}];
  if(['crm.lead/read','sale.order/read','purchase.order/read','account.move/read','stock.picking/read'].includes(route))return business.deleted?[]:[{...structuredClone(business),id:args.ids[0]}];
  if(route==='ir.attachment/search_read')return structuredClone(files.filter(f=>f.res_model===model&&f.res_id===703));
  if(route==='ir.attachment/create'){
   const ids=[];for(const value of args.vals_list){const bytes=Uint8Array.from(Buffer.from(value.raw,'base64'));const id=nextFile++;files.push({...value,id,file_size:bytes.length,checksum:await digestHex('SHA-1',bytes)});ids.push(id);}if(attachmentHook)await attachmentHook();return ids;
  }
  if(route==='ir.attachment/generate_access_token')return args.ids.map(id=>'token-'+id);
  if(['crm.lead/message_post','sale.order/message_post','purchase.order/message_post','account.move/message_post','stock.picking/message_post','project.task/message_post'].includes(route)){
   const commit=()=>{const id=301+messages.length;messages.push({...args,id,model:route.split('/')[0],res_id:args.ids[0]});return [id];};
   if(postHook)return postHook(commit);return commit();
  }
  if(route==='mail.message/read')return structuredClone(messages.filter(m=>args.ids.includes(m.id)));
  throw new Error('Unexpected API call '+route);
 };
 const importer=createOpportunityImporter({storage,call,lookup:async()=>{throw new Error('No global lookup for existing-record attachments');},lookupTarget:async(c,mid,t)=>{searches++;const m=messages.find(m=>m.model===t.model&&m.res_id===t.id);return m?{status:'found',model:m.model,resId:m.res_id,odooMessageId:m.id}:{status:'not_found'};}});
 const payload={...email,attachments};
 const target={model,id:703,name:business.name,partnerId:7};
 return {importer,business,requests,files,messages,data,target,payload,searches:()=>searches,setPost:fn=>postHook=fn,setAttachment:fn=>attachmentHook=fn,run:(selected=target)=>importer.attach(cfg,12,payload,selected)};
}
test("preset and discovered chatter models post to exactly the selected ID without creating or changing business records",async()=>{
 for(const model of ['crm.lead','sale.order','purchase.order','account.move','stock.picking','project.task']){
  const f=fixture(model);const before=structuredClone(f.business);const result=await f.run();
  assert.equal(result.status,'attached');assert.equal(result.model,model);assert.equal(result.resId,703);
  assert.deepEqual(f.business,before);assert.equal(f.searches(),0);
  assert.equal(f.requests.filter(r=>r.route.endsWith('/create')||r.route.endsWith('/write')).length,0);
  const post=f.requests.find(r=>r.route===model+'/message_post').args;
  assert.deepEqual(post.ids,[703]);assert.equal(post.email_from,email.from);assert.equal(post.message_id,'<'+email.messageId+'>');assert.equal(post.date,email.date);assert.equal(post.body,email.html);assert.equal(post.author_id,false);
  assert.equal(post.notify_skip_followers,true);assert.deepEqual(post.partner_ids,[]);assert.equal(post.outgoing_email_to,false);
  assert.equal(post.context.disable_attachment_import,true);assert.equal(post.context.mark_so_as_sent,false);assert.equal(post.context.mark_rfq_as_sent,false);
  assert.equal(f.requests.some(r=>r.route.startsWith('ir.attachment/')),false);
  await f.run();assert.equal(f.searches(),0);assert.equal(f.messages.length,1);
 }
});

test("a purchase attachment remains linked to its order and preserves RFQ or confirmed status",async()=>{
 const file={name:'supplier-quote.pdf',type:'application/pdf',size:3,base64:Buffer.from([1,2,3]).toString('base64'),contentId:''};
 for(const state of ['draft','sent','to approve','purchase','done']){
  const f=fixture('purchase.order',[file]);f.business.state=state;
  const before=structuredClone(f.business);const result=await f.run();
  assert.equal(result.model,'purchase.order');assert.equal(result.resId,703);assert.equal(result.url,cfg.url+'/odoo/purchase.order/703');
  assert.deepEqual(f.business,before);assert.equal(f.files[0].res_model,'purchase.order');assert.equal(f.files[0].res_id,703);assert.equal(f.files[0].raw,file.base64);
  assert.deepEqual(f.messages[0].attachment_ids,[100]);assert.equal(f.messages[0].model,'purchase.order');assert.equal(f.messages[0].res_id,703);
  assert.deepEqual(f.requests.filter(r=>r.route.endsWith('/create')||r.route.endsWith('/write')).map(r=>r.route),['ir.attachment/create']);
  assert.equal(f.searches(),0);
 }
});
test("real attachment bytes, record linkage and inline images survive the existing-invoice path",async()=>{
 const bytes=Uint8Array.from([0,255,7,128]);const file={name:'drawing.png',type:'image/png',size:bytes.length,base64:Buffer.from(bytes).toString('base64'),contentId:'image@test'};
 const f=fixture('account.move',[file]);f.payload.html='<img src="cid:image@test">';await f.run();
 assert.equal(f.files[0].raw,file.base64);assert.equal(f.files[0].res_model,'account.move');assert.equal(f.files[0].res_id,703);
 assert.deepEqual(f.messages[0].attachment_ids,[100]);assert.match(f.messages[0].body,/web\/image\/100\?access_token=token-100/);
});
test("a completed email can also be attached to a different record without moving the original",async()=>{
 const f=fixture();await f.run();const before=f.requests.length;
 const result=await f.importer.attach(cfg,12,f.payload,{model:'sale.order',id:703,name:'DOC703',partnerId:7});
 assert.equal(result.status,'existing');assert.equal(f.messages.length,1);
 // Same numeric ID in a different model is a different destination.
 const elsewhere=await f.importer.attach(cfg,12,f.payload,{model:'account.move',id:703});
 assert.equal(elsewhere.status,'attached');assert.equal(elsewhere.url,cfg.url+'/odoo/account.move/703');
 assert.ok(f.requests.length>before);assert.equal(f.messages.length,2);
});
test("an uncertain post is reconciled if committed and never blindly repeated if absent",async()=>{
 for(const model of ['sale.order','purchase.order'])for(const committed of [true,false]){
  const f=fixture(model);let once=true;
  f.setPost(commit=>{if(once){once=false;if(committed)commit();throw new Error('Response timed out');}return commit();});
  await assert.rejects(f.run(),/timed out/);
  if(committed)assert.equal((await f.run()).status,'existing');else await assert.rejects(f.run(),/uncertain/);
  assert.equal(f.requests.filter(r=>r.route.endsWith('/message_post')).length,1);
 }
});
test("an uncertain attachment upload can reconcile committed files without uploading another copy",async()=>{
 const file={name:'file.pdf',type:'application/pdf',size:3,base64:Buffer.from([1,2,3]).toString('base64'),contentId:''};
 const f=fixture('sale.order',[file]);let once=true;f.setAttachment(()=>{if(once){once=false;throw new Error('Upload timed out');}});
 await assert.rejects(f.run(),/timed out/);assert.equal((await f.run()).status,'attached');
 assert.equal(f.files.length,1);assert.equal(f.requests.filter(r=>r.route==='ir.attachment/create').length,1);
});
test("deleted targets and changed customers are rejected before checking duplicates or writing",async()=>{
 const f=fixture();f.business.deleted=true;await assert.rejects(f.run(),/no longer available/);
 delete f.business.deleted;f.business.partner_id=[8,'Different customer'];await assert.rejects(f.run(),/customer changed/);
 assert.equal(f.searches(),0);assert.equal(f.messages.length,0);assert.equal(f.files.length,0);
});
test("an unfinished existing-record import cannot turn into new opportunity creation",async()=>{
 const f=fixture();f.setPost(()=>{throw new Error('Timed out');});await assert.rejects(f.run(),/Timed out/);
 await assert.rejects(f.importer.run(cfg,{uid:12},f.payload),/unfinished import/);
 assert.equal(f.requests.some(r=>r.route==='crm.lead/create'),false);
});
test("a message on another record does not block an explicit attachment to the selected record",async()=>{
 const f=fixture('sale.order');f.messages.push({id:800,model:'stock.picking',res_id:9});
 const result=await f.run();assert.equal(result.status,'attached');
 assert.equal(result.url,cfg.url+'/odoo/sale.order/703');assert.equal(f.searches(),0);
 assert.equal(f.requests.some(r=>r.route==='sale.order/message_post'),true);
});
