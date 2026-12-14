// GPL-2.0. Existing-record link and identity contracts, 2026-12-07.
import {test} from "node:test";
import assert from "node:assert/strict";
import {parseRecordUrl,resolveRecordUrl,readRecordTarget} from "../lib/recordTargets.js";
const cfg={url:"https://elkor-staging-2026-12-07.odoo.com",db:""};
const order={id:703,name:"S00703",partner_id:[9,"Example customer"],state:"draft"};
test("supports the user's sales URL through action metadata rather than guessing its model",async()=>{
 const calls=[];
 const result=await resolveRecordUrl(cfg,cfg.url+"/odoo/sales/703",async(c,route,args)=>{
  calls.push({route,args});
  if(route==='ir.actions.act_window/search_read')return [{id:7,type:'ir.actions.act_window',res_model:'sale.order'}];
  assert.equal(route,'sale.order/read');return [order];
 });
 assert.deepEqual(calls[0].args.domain,[["path","=","sales"]]);
 assert.deepEqual(calls[1].args.ids,[703]);
 assert.ok(calls[1].args.fields.includes('name'));
 assert.equal(result.kind,'Quotation');assert.equal(result.customer,'Example customer');assert.equal(result.id,703);
});

test("the user's purchase URL resolves the purchase action and reads the exact selected order",async()=>{
 const calls=[];
 const result=await resolveRecordUrl(cfg,cfg.url+'/odoo/purchase/187',async(c,route,args)=>{
  calls.push({route,args});
  if(route==='ir.actions.act_window/search_read')return [{id:19,type:'ir.actions.act_window',res_model:'purchase.order'}];
  assert.equal(route,'purchase.order/read');assert.deepEqual(args.ids,[187]);
  return [{id:187,name:'P00187',partner_id:[11,'Example vendor'],state:'purchase'}];
 });
 assert.deepEqual(calls[0].args.domain,[["path","=","purchase"]]);
 assert.ok(calls[1].args.fields.includes('name'));assert.ok(calls[1].args.fields.includes('partner_id'));assert.ok(calls[1].args.fields.includes('state'));
 assert.equal(result.kind,'Purchase order');assert.equal(result.name,'P00187');assert.equal(result.customer,'Example vendor');assert.equal(result.id,187);
 assert.equal(result.url,cfg.url+'/odoo/purchase.order/187');
 for(const path of ['/odoo/purchase.order/187','/odoo/m-purchase.order/187','/web#model=purchase.order&id=187&view_type=form'])assert.deepEqual(parseRecordUrl(cfg,cfg.url+path),{model:'purchase.order',id:187});
});

test("purchase requests for quotation and confirmed orders retain their actual status",async()=>{
 const states=[['draft','Request for quotation','Request for quotation'],['sent','Request for quotation','RFQ sent'],['to approve','Purchase order','To approve'],['purchase','Purchase order','Purchase order'],['done','Purchase order','Locked'],['cancel','Purchase order','Cancelled']];
 for(const [state,kind,label] of states){
  const result=await readRecordTarget(cfg,{model:'purchase.order',id:187},async()=>[{id:187,name:'P00187',partner_id:[11,'Example vendor'],state}]);
  assert.equal(result.kind,kind);assert.equal(result.state,label);assert.equal(result.partnerId,11);
 }
});
test("canonical, model-prefixed and legacy form URLs retain model and record identity",()=>{
 for(const path of ['/odoo/sale.order/703','/odoo/m-sale.order/703','/web#model=sale.order&id=703&view_type=form'])assert.deepEqual(parseRecordUrl(cfg,cfg.url+path),{model:'sale.order',id:703});
 assert.deepEqual(parseRecordUrl(cfg,cfg.url+'/odoo/action-72/703'),{actionId:72,id:703});
 assert.deepEqual(parseRecordUrl(cfg,cfg.url+'/odoo/sales/703/invoices/24'),{actionPath:'invoices',id:24});
});

test("configured primary and alias domains accept modern and legacy record links",()=>{
 const config={...cfg,url:'https://elkor.odoo.com',urlAlias:'https://hub.elkor.net',db:'elkor'};
 for(const origin of [config.url,config.urlAlias]){
  for(const path of ['/odoo/sale.order/703','/odoo/m-sale.order/703','/web#model=sale.order&id=703&view_type=form','/odoo/sale.order/703?db=elkor']){
   assert.deepEqual(parseRecordUrl(config,origin+path),{model:'sale.order',id:703});
  }
 }
 assert.throws(()=>parseRecordUrl({...config,urlAlias:''},config.urlAlias+'/odoo/sale.order/703'));
});

test("every comma-separated alias accepts modern and legacy record links with exact origins",()=>{
 const aliases=['https://hub.elkor.net','https://portal.elkor.net','https://office.elkor.net'];
 const config={...cfg,url:'https://elkor.odoo.com',urlAlias:aliases.join(', '),db:'elkor'};
 for(const origin of [config.url,...aliases]){
  for(const path of ['/odoo/sale.order/703','/odoo/m-sale.order/703','/web#model=sale.order&id=703&view_type=form','/odoo/sale.order/703?db=elkor']){
   assert.deepEqual(parseRecordUrl(config,origin+path),{model:'sale.order',id:703});
  }
 }
 for(const url of ['https://portal.elkor.net.attacker.invalid/odoo/sale.order/703','https://sub.office.elkor.net/odoo/sale.order/703','https://office.elkor.net:444/odoo/sale.order/703','https://portal.elkor.net/odoo/sale.order/703?db=another','https://office.elkor.net/odoo/sale.order/703?access_token=example']){
  assert.throws(()=>parseRecordUrl(config,url),undefined,url);
 }
 assert.throws(()=>parseRecordUrl({...config,urlAlias:aliases[0]},aliases[1]+'/odoo/sale.order/703'));
});

test("second and third aliases resolve through the primary connection and return primary links",async()=>{
 const aliases=['https://hub.elkor.net','https://portal.elkor.net','https://office.elkor.net'];
 const config={...cfg,url:'https://elkor.odoo.com',urlAlias:aliases.join(', ')};
 for(const origin of aliases.slice(1)){
  const calls=[];
  const result=await resolveRecordUrl(config,origin+'/odoo/sales/703',async(c,route,args)=>{
   assert.equal(c.url,config.url);calls.push(route);
   if(route==='ir.actions.act_window/search_read')return [{id:7,type:'ir.actions.act_window',res_model:'sale.order'}];
   assert.equal(route,'sale.order/read');assert.deepEqual(args.ids,[703]);return [order];
  });
  assert.deepEqual(calls,['ir.actions.act_window/search_read','sale.order/read']);
  assert.equal(result.url,config.url+'/odoo/sale.order/703');
 }
});

test("alias links resolve through the primary connection and produce primary links",async()=>{
 const config={...cfg,url:'https://elkor.odoo.com',urlAlias:'https://hub.elkor.net'};
 const calls=[];
 const result=await resolveRecordUrl(config,config.urlAlias+'/odoo/sales/703',async(c,route,args)=>{
  assert.equal(c.url,config.url);calls.push(route);
  if(route==='ir.actions.act_window/search_read')return [{id:7,type:'ir.actions.act_window',res_model:'sale.order'}];
  assert.equal(route,'sale.order/read');assert.deepEqual(args.ids,[703]);return [order];
 });
 assert.deepEqual(calls,['ir.actions.act_window/search_read','sale.order/read']);
 assert.equal(result.url,config.url+'/odoo/sale.order/703');
});

test("an alias does not permit other origins, credentials, share links or another database",async()=>{
 const config={...cfg,url:'https://elkor.odoo.com',urlAlias:'https://hub.elkor.net',db:'elkor'};
 for(const url of [
  'https://hub.elkor.net.attacker.invalid/odoo/sale.order/703',
  'https://sub.hub.elkor.net/odoo/sale.order/703',
  'https://hub.elkor.net:444/odoo/sale.order/703',
  'http://hub.elkor.net/odoo/sale.order/703',
  'https://user:password@hub.elkor.net/odoo/sale.order/703',
  'https://other.odoo.com/odoo/sale.order/703',
  'https://hub.elkor.net/odoo/sale.order/703?access_token=example',
  'https://hub.elkor.net/odoo/sale.order/703?db=another',
 ]){
  let calls=0;await assert.rejects(resolveRecordUrl(config,url,async()=>{calls++;return [];}));assert.equal(calls,0,url);
 }
});
test("cross-server, malformed, ambiguous, list, portal and unsaved links fail before API calls",async()=>{
 for(const url of ['https://other.odoo.com/odoo/sales/703',cfg.url+':444/odoo/sales/703','https://name:pass@elkor-staging-2026-12-07.odoo.com/odoo/sales/703',cfg.url+'/odoo/sales',cfg.url+'/odoo/sales/new',cfg.url+'/odoo/sales/0',cfg.url+'/odoo/m-res%2Fpartner/703',cfg.url+'/my/orders/703?access_token=secret',cfg.url+'/web#model=sale.order&id=1&id=2',cfg.url+'/odoo/sales/703?db=other']){
  let calls=0;await assert.rejects(resolveRecordUrl(cfg,url,async()=>{calls++;return [];}));assert.equal(calls,0,url);
 }
});
test("numeric actions must resolve to one allowed window-action model",async()=>{
 let calls=0;
 const target=await resolveRecordUrl(cfg,cfg.url+'/odoo/action-72/703',async(c,route,args)=>{
  calls++;if(calls===1){assert.equal(route,'ir.actions.act_window/read');assert.deepEqual(args.ids,[72]);return [{id:72,type:'ir.actions.act_window',res_model:'sale.order'}];}return [{...order,state:'sale'}];
 });assert.equal(target.kind,'Sales order');
 for(const action of [[],[{type:'ir.actions.server',res_model:'sale.order'}],[{type:'ir.actions.act_window',res_model:'bad/model'}]])await assert.rejects(resolveRecordUrl(cfg,cfg.url+'/odoo/action-72/703',async()=>action));
});
test("record kinds and actual customer details are validated including draft invoices",async()=>{
 const cases=[['crm.lead',{...order,type:'opportunity',active:true},'Opportunity'],['account.move',{...order,name:false,move_type:'out_invoice'},'Customer invoice'],['account.move',{...order,move_type:'in_invoice'},'Vendor bill'],['stock.picking',{...order,picking_type_code:'outgoing'},'Delivery order']];
 for(const [model,row,kind] of cases){const result=await readRecordTarget(cfg,{model,id:703},async()=>[row]);assert.equal(result.kind,kind);assert.equal(result.partnerId,9);assert.ok(result.name);}
});
test("deleted records, inaccessible records and malformed rows remain errors",async()=>{
 for(const [model,value] of [['sale.order',[]],['sale.order',[{id:704,name:'Wrong',partner_id:false}]],['sale.order',[{id:703}]]])await assert.rejects(readRecordTarget(cfg,{model,id:703},async()=>value));
 await assert.rejects(readRecordTarget(cfg,{model:'sale.order',id:703},async()=>{throw new Error('Access denied');}),/Access denied/);
});

test("other records with chatter include archived CRM leads, credits, journal entries and all transfer directions",async()=>{
 const cases=[['crm.lead',{...order,type:'lead',active:false}],['account.move',{...order,move_type:'entry'}],['account.move',{...order,move_type:'out_refund'}],['account.move',{...order,move_type:'in_refund'}],['stock.picking',{...order,picking_type_code:'incoming'}],['stock.picking',{...order,picking_type_code:'internal'}]];
 for(const [model,row] of cases){const result=await readRecordTarget(cfg,{model,id:703},async()=>[row]);assert.equal(result.model,model);assert.equal(result.id,703);assert.ok(result.kind);}
});

function genericFixture({model='project.task',metadata,fields,row,handler}={}){
 const requests=[];
 const modelInfo=metadata===undefined?[{id:45,model,name:'Task',is_mail_thread:true,transient:false}]:metadata;
 const fieldInfo=fields===undefined?{display_name:{type:'char'},partner_id:{type:'many2one',relation:'res.partner'},state:{type:'selection',selection:[['open','In progress'],['done','Done']]}}:fields;
 const record=row===undefined?[{id:44,display_name:'Prepare drawing',partner_id:[9,'Example contact'],state:'open'}]:row;
 const call=async(c,route,args)=>{
  requests.push({route,args});
  if(handler){const result=await handler(route,args);if(result!==undefined)return result;}
  if(route==='ir.model/search_read')return modelInfo;
  if(route===model+'/fields_get')return fieldInfo;
  if(route===model+'/search_read')return record;
  throw new Error('Unexpected generic API call '+route);
 };
 return {requests,call,model};
}

test("a discovered chatter model uses runtime metadata and an exact row search for its preview",async()=>{
 const f=genericFixture();
 const result=await readRecordTarget(cfg,{model:f.model,id:44},f.call);
 assert.deepEqual(f.requests.map(r=>r.route),['ir.model/search_read','project.task/fields_get','project.task/search_read']);
 assert.deepEqual(f.requests[0].args.domain,[['model','=','project.task']]);
 assert.ok(f.requests[0].args.fields.includes('is_mail_thread'));
 assert.deepEqual(f.requests[2].args.domain,[['id','=',44]]);assert.equal(f.requests[2].args.context.active_test,false);assert.ok(f.requests[2].args.limit>0);
 assert.deepEqual(f.requests[2].args.fields,['display_name','partner_id','state']);
 assert.equal(result.kind,'Task');assert.equal(result.name,'Prepare drawing');assert.equal(result.customer,'Example contact');assert.equal(result.partnerId,9);assert.equal(result.state,'In progress');assert.equal(result.partnerLabel,'Contact');
 assert.equal(result.url,cfg.url+'/odoo/project.task/44');
 assert.deepEqual(parseRecordUrl(cfg,cfg.url+'/odoo/res.partner/44'),{model:'res.partner',id:44});
 assert.deepEqual(parseRecordUrl(cfg,cfg.url+'/odoo/m-x_work_request/44'),{model:'x_work_request',id:44});
});

test("models without chatter, unavailable models and transient wizards are rejected before reading their records",async()=>{
 for(const metadata of [[],[{model:'project.task',name:'Task',is_mail_thread:false,transient:false}],[{model:'project.task',name:'Wizard',is_mail_thread:true,transient:true}],[{model:'different.model',name:'Wrong',is_mail_thread:true,transient:false}]]){
  const f=genericFixture({metadata});await assert.rejects(readRecordTarget(cfg,{model:f.model,id:44},f.call));
  assert.deepEqual(f.requests.map(r=>r.route),['ir.model/search_read']);
 }
});

test("generic records need no customer or state field and unrelated relation fields are not read",async()=>{
 for(const fields of [{display_name:{type:'char'}},{display_name:{type:'char'},partner_id:{type:'many2one',relation:'res.users'},state:{type:'many2many',relation:'res.partner'}}]){
  const f=genericFixture({fields,row:[{id:44,display_name:'Custom document'}]});
  const result=await readRecordTarget(cfg,{model:f.model,id:44},f.call);
  assert.deepEqual(f.requests.at(-1).args.fields,['display_name']);assert.equal(result.name,'Custom document');assert.equal(result.partnerId,false);assert.equal(result.state,'');
 }
});

test("a generic name cannot stand in for an absent row or failed permission check",async()=>{
 for(const row of [[],[{id:45,display_name:'Wrong'}],[{id:44}],[{id:44,display_name:false}]]){
  const f=genericFixture({row});await assert.rejects(readRecordTarget(cfg,{model:f.model,id:44},f.call));
 }
 for(const deniedRoute of ['ir.model/search_read','project.task/fields_get','project.task/search_read']){
  const f=genericFixture({handler:route=>{if(route===deniedRoute)throw new Error('Access denied');}});
  await assert.rejects(readRecordTarget(cfg,{model:f.model,id:44},f.call),/Access denied/);
 }
});

test("a Studio model URL without dots resolves through chatter metadata and rechecks each actual row",async()=>{
 let deleted=false;
 const f=genericFixture({model:'x_custom_record',metadata:[{id:46,model:'x_custom_record',name:'Custom record',is_mail_thread:true,transient:false}],fields:{display_name:{type:'char'}},row:[{id:44,display_name:'Custom request 44'}],handler:route=>{
  if(route==='ir.actions.act_window/search_read')return [];
  if(route==='x_custom_record/search_read'&&deleted)return [];
 }});
 const result=await resolveRecordUrl(cfg,cfg.url+'/odoo/x_custom_record/44',f.call);
 assert.deepEqual(f.requests[0].args.domain,[['path','=','x_custom_record']]);
 assert.deepEqual(f.requests[1].args.domain,[['model','=','x_custom_record']]);
 assert.equal(result.model,'x_custom_record');assert.equal(result.kind,'Custom record');assert.equal(result.id,44);assert.equal(result.name,'Custom request 44');
 assert.equal(result.url,cfg.url+'/odoo/x_custom_record/44');
 await readRecordTarget(cfg,{model:'x_custom_record',id:44},f.call);
 deleted=true;await assert.rejects(readRecordTarget(cfg,{model:'x_custom_record',id:44},f.call),/no longer available/);
 assert.equal(f.requests.filter(r=>r.route==='ir.model/search_read').length,1);assert.equal(f.requests.filter(r=>r.route==='x_custom_record/fields_get').length,1);
 const recordReads=f.requests.filter(r=>r.route==='x_custom_record/search_read');assert.equal(recordReads.length,3);
 for(const read of recordReads)assert.deepEqual(read.args.domain,[['id','=',44]]);
});

test("generic integer selection zero retains its label instead of becoming an empty state",async()=>{
 const f=genericFixture({fields:{display_name:{type:'char'},state:{type:'selection',selection:[[0,'Waiting'],[1,'Completed']]}},row:[{id:44,display_name:'A custom process',state:0}]});
 const result=await readRecordTarget(cfg,{model:f.model,id:44},f.call);
 assert.equal(result.state,'Waiting');assert.deepEqual(f.requests.at(-1).args.fields,['display_name','state']);
});
