// Record-search UI behavior with fictional Thunderbird/Odoo data. GPL-2.0.
import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import {createFakeBrowser, settle} from "./helpers/fakeBrowser.js";
import {documentFromHtml} from "./helpers/fakeDom.js";

const html = readFileSync(new URL("../import.html", import.meta.url), "utf8");
const script = readFileSync(new URL("../import.js", import.meta.url), "utf8");
const target = {model:"sale.order",id:703,kind:"Quotation",name:"S00703",customer:"Example customer",state:"Quotation",url:"https://test.odoo.com/odoo/sale.order/703"};
const types = [{model:"sale.order",label:"Sales orders / quotations",global:true},{model:"project.task",label:"Tasks",global:true},{model:"x_custom_record",label:"Custom record",global:false}];
const preview = {ok:true,token:"search-review-token",subject:"Customer enquiry",from:"Buyer <buyer@example.invalid>",replyTo:"buyer@example.invalid",date:"2026-12-11 12:00:00",owner:"Test user",team:"Sales",stage:"New",server:"https://test.odoo.com",hasReferences:false,attachments:[]};

function openSearchPage(handler = () => undefined) {
  const fake = createFakeBrowser({onSendMessage: async message => {
    const override = await handler(message);
    if (override !== undefined) return override;
    if (message.action === "prepareImport") return preview;
    if (message.action === "getRecordSearchTypes") return {ok:true,types};
    if (message.action === "searchRecordTargets") return {ok:true,results:[target],truncated:false,failures:[]};
    if (message.action === "checkRecordTarget") return {ok:true,target};
    if (message.action === "importOpportunity") return {ok:true,status:"attached",target,url:target.url};
    return {ok:true};
  }});
  const document = documentFromHtml(html);
  const context = vm.createContext({browser:fake.browser,document,URLSearchParams,URL,location:{search:"?message=123&mode=existing"},window:{close(){}}});
  const loaded = vm.runInContext("(async () => {\n" + script + "\n})()", context);
  return {...fake,el:id => document.getElementById(id),loaded};
}

const requests = (page,action) => page.sentMessages.filter(message => message.action === action);
const resultButtons = page => [...page.el("searchResults").walk()].filter(element => element.tagName === "BUTTON");
async function ready(page, enterSearch = true) {
  await page.loaded;await settle();
  if (enterSearch) {await page.el("searchTab").click();await settle();}
}
async function query(page,value) {page.el("recordQuery").value=value;await page.el("recordQuery").dispatch("input");}
async function search(page,value = "S00703") {await query(page,value);await page.el("searchRecords").click();await settle();}

test("record types load only when Search is first opened in a review", async () => {
  const page=openSearchPage();await ready(page,false);
  assert.equal(requests(page,"getRecordSearchTypes").length,0);
  await page.el("recentTab").click();await page.el("urlTab").click();
  assert.equal(requests(page,"getRecordSearchTypes").length,0);
  await page.el("searchTab").click();await settle();
  assert.equal(requests(page,"getRecordSearchTypes").length,1);
  assert.equal(requests(page,"getRecordSearchTypes")[0].token,preview.token);
  assert.equal(page.el("recordType").options[0].value,"");
  assert.match(page.el("recordType").options[0].textContent,/common/i);
  assert.equal(page.el("recordType").options.some(option => option.value === "x_custom_record"),true);
  assert.equal(requests(page,"searchRecordTargets").length,0);
  assert.equal(requests(page,"importOpportunity").length,0);
  assert.equal(page.el("add").disabled,true);
  await page.el("urlTab").click();await page.el("recentTab").click();await page.el("searchTab").click();
  assert.equal(requests(page,"getRecordSearchTypes").length,1);
});

test("search requires a bounded query and sends trimmed text with its type filter", async () => {
  const page=openSearchPage();await ready(page);
  for (const value of [""," ","x","x".repeat(121)]) {
    await query(page,value);await page.el("searchRecords").click();
  }
  assert.equal(requests(page,"searchRecordTargets").length,0);
  page.el("recordType").value="sale.order";
  await search(page,"  S00703  ");
  const request=requests(page,"searchRecordTargets")[0];
  assert.equal(request.query,"S00703");assert.equal(request.model,"sale.order");assert.equal(request.token,preview.token);
  assert.equal(resultButtons(page).length,1);
  assert.equal(requests(page,"checkRecordTarget").length,0);
  assert.equal(requests(page,"importOpportunity").length,0);
  assert.equal(page.el("add").disabled,true);
});

test("selecting a search result checks the exact record before allowing an attachment", async () => {
  let finishCheck;
  const page=openSearchPage(message => message.action === "checkRecordTarget" ? new Promise(resolve => {finishCheck=resolve;}) : undefined);
  await ready(page);await search(page);
  const checking=resultButtons(page)[0].click();await settle();
  assert.equal(requests(page,"checkRecordTarget")[0].url,target.url);
  assert.equal(page.el("targetUrl").value,target.url);
  assert.equal(page.el("add").disabled,true);
  assert.equal(requests(page,"importOpportunity").length,0);
  finishCheck({ok:true,target:{...target,name:"S00703 current"}});await checking;await settle();
  assert.equal(page.el("targetName").textContent,"S00703 current");
  assert.equal(page.el("add").disabled,false);
});

test("a searched destination is posted only after Attach email is clicked", async () => {
  const page=openSearchPage();await ready(page);await search(page);await resultButtons(page)[0].click();
  assert.equal(requests(page,"importOpportunity").length,0);
  await page.el("add").click();
  assert.equal(requests(page,"importOpportunity").length,1);
  assert.equal(requests(page,"importOpportunity")[0].targetUrl,target.url);
  assert.match(page.el("status").textContent,/Quotation: S00703/);
});

test("editing a query or changing type clears a checked destination and stale results", async () => {
  for (const edit of ["query","type"]) {
    const page=openSearchPage();await ready(page);await search(page);await resultButtons(page)[0].click();
    assert.equal(page.el("add").disabled,false);
    if(edit === "query") await query(page,"Another record");
    else {page.el("recordType").value="project.task";await page.el("recordType").dispatch("change");}
    assert.equal(page.el("add").disabled,true);
    assert.equal(page.el("targetPreview").hidden,true);
    assert.equal(resultButtons(page).length,0);
    assert.equal(page.el("open").style.display,"none");
  }
});

test("a failed record check after selecting a search result leaves Attach email disabled", async () => {
  const page=openSearchPage(message => message.action === "checkRecordTarget" ? {ok:false,error:"Record no longer accessible"} : undefined);
  await ready(page);await search(page);await resultButtons(page)[0].click();
  assert.equal(page.el("add").disabled,true);
  assert.equal(page.el("targetPreview").hidden,true);
  assert.match(page.el("status").textContent,/no longer accessible/);
  assert.equal(requests(page,"importOpportunity").length,0);
});

test("search failures remain visible and are distinct from an empty successful search", async () => {
  for (const failure of [() => ({ok:false,error:"Search timed out"}),() => {throw new Error("Connection unavailable");}]) {
    const page=openSearchPage(message => message.action === "searchRecordTargets" ? failure() : undefined);
    await ready(page);await search(page);
    assert.match(page.el("searchStatus").textContent,/timed out|Connection unavailable/);
    assert.doesNotMatch(page.el("searchStatus").textContent,/no (?:records|results|matches)/i);
    assert.equal(resultButtons(page).length,0);assert.equal(page.el("add").disabled,true);
    assert.equal(page.el("searchRecords").disabled,false);
  }
  const empty=openSearchPage(message => message.action === "searchRecordTargets" ? {ok:true,results:[],failures:[],truncated:false} : undefined);
  await ready(empty);await search(empty);
  assert.match(empty.el("searchStatus").textContent,/no (?:matching records|records|results|matches)/i);
});

test("partial search failures and truncated results explain how to refine the search", async () => {
  const page=openSearchPage(message => message.action === "searchRecordTargets" ? {ok:true,results:[target],truncated:true,failures:[{label:"Tasks",message:"Access denied"}]} : undefined);
  await ready(page);await search(page);
  assert.equal(resultButtons(page).length,1);
  assert.match(page.el("searchStatus").textContent,/Tasks/);
  assert.match(page.el("searchStatus").textContent,/Access denied/);
  assert.match(page.el("searchStatus").textContent,/refine|narrow|more|limit/i);
  assert.equal(page.el("add").disabled,true);
});

test("result and failure labels remain plain text", async () => {
  const markup='<img src=x onerror="alert(1)">';
  const page=openSearchPage(message => message.action === "searchRecordTargets" ? {ok:true,results:[{...target,name:markup,kind:markup}],truncated:false,failures:[{label:markup,message:markup}]} : undefined);
  await ready(page);await search(page);
  assert.match(resultButtons(page)[0].textContent,/<img/);
  assert.equal([...resultButtons(page)[0].walk()].some(element => element.tagName === "IMG"),false);
  assert.match(page.el("searchStatus").textContent,/<img/);
  assert.equal(page.el("searchStatus").children.length,0);
});

test("late search responses cannot restore results after the query changes", async () => {
  let finish;
  const page=openSearchPage(message => message.action === "searchRecordTargets" ? new Promise(resolve => {finish=resolve;}) : undefined);
  await ready(page);await query(page,"S00703");
  const searching=page.el("searchRecords").click();await settle();
  await query(page,"Different record");
  finish({ok:true,results:[target],truncated:false,failures:[]});await searching;await settle();
  assert.equal(resultButtons(page).length,0);
  assert.equal(page.el("add").disabled,true);
});

test("Enter and repeated clicks start only one search while a request is pending", async () => {
  let finish;
  const page=openSearchPage(message => message.action === "searchRecordTargets" ? new Promise(resolve => {finish=resolve;}) : undefined);
  await ready(page);await query(page,"S00703");
  const entering=page.el("recordQuery").dispatch("keydown",{key:"Enter"});await settle();
  for (const id of ["recordQuery","recordType","searchRecords","mode","checkTarget","targetUrl"]) assert.equal(page.el(id).disabled,true,id);
  await page.el("searchRecords").click();
  await page.el("recordQuery").dispatch("keydown",{key:"Enter"});
  assert.equal(requests(page,"searchRecordTargets").length,1);
  assert.equal(page.el("add").disabled,true);
  finish({ok:true,results:[target],truncated:false,failures:[]});await entering;await settle();
  assert.equal(resultButtons(page).length,1);
});

test("a delayed type list from an old review cannot replace the current account's choices", async () => {
  let finishOldTypes,preparations=0,typeLoads=0;
  const page=openSearchPage(message => {
    if(message.action === "prepareImport") return {...preview,token:`review-${++preparations}`};
    if(message.action === "getRecordSearchTypes") {
      if(++typeLoads === 1) return new Promise(resolve => {finishOldTypes=resolve;});
      return {ok:true,types:[types[0]]};
    }
  });
  await ready(page,false);
  const oldTypes=page.el("searchTab").click();await settle();
  assert.equal(typeof finishOldTypes,"function");
  page.el("mode").value="new";await page.el("mode").dispatch("change");
  page.el("mode").value="existing";await page.el("mode").dispatch("change");
  await page.el("searchTab").click();await settle();
  assert.equal(preparations,3);
  finishOldTypes({ok:true,types:[{model:"x_old_record",label:"Old account's record",global:false}]});
  await oldTypes;await settle();
  assert.equal(page.el("recordType").options.some(option => option.value === "sale.order"),true);
  assert.equal(page.el("recordType").options.some(option => option.value === "x_old_record"),false);
  await search(page);
  assert.equal(requests(page,"searchRecordTargets")[0].token,"review-3");
});

test("an unavailable type list leaves common search and pasted links usable", async () => {
  const page=openSearchPage(message => message.action === "getRecordSearchTypes" ? {ok:false,error:"Could not read model metadata"} : undefined);
  await ready(page);
  assert.match(page.el("searchStatus").textContent,/Could not read model metadata/);
  assert.equal(page.el("recordType").options.length,1);
  assert.equal(page.el("searchRecords").disabled,false);
  assert.equal(page.el("checkTarget").disabled,false);
  await search(page);
  assert.equal(requests(page,"searchRecordTargets")[0].model,"");
  assert.equal(resultButtons(page).length,1);
});

test("unsafe or inconsistent search result links are rejected before destination checking", async () => {
  for(const badTarget of [
    {...target,url:"https://another.example/odoo/sale.order/703"},
    {...target,url:"javascript:alert(1)"},
    {...target,id:704},
    {...target,model:"bad/model"},
  ]) {
    const page=openSearchPage(message => message.action === "searchRecordTargets" ? {ok:true,results:[badTarget],truncated:false,failures:[]} : undefined);
    await ready(page);await search(page);
    assert.match(page.el("searchStatus").textContent,/invalid search result/i);
    assert.equal(resultButtons(page).length,0);
    assert.equal(requests(page,"checkRecordTarget").length,0);
    assert.equal(page.el("add").disabled,true);
  }
});
