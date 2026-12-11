import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import {createFakeBrowser} from "./helpers/fakeBrowser.js";
import {documentFromHtml} from "./helpers/fakeDom.js";
test("ordinary preview skips duplicate search and explicit Recheck requests it", async()=>{
 const fb=createFakeBrowser({onSendMessage:async()=>({ok:true,token:"preview",subject:"Test",attachments:[]})});
 const document=documentFromHtml(readFileSync(new URL("../import.html",import.meta.url),"utf8"));
 const context=vm.createContext({browser:fb.browser,document,URLSearchParams,location:{search:"?message=1"},window:{close(){}}});
 const script=readFileSync(new URL("../import.js",import.meta.url),"utf8");
 await vm.runInContext("(async()=>{"+script+"})()",context);
 assert.equal(fb.sentMessages[0].checkStatus,false);
 await document.getElementById("check").click();
 assert.equal(fb.sentMessages.at(-1).checkStatus,true);
});
