import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequestScheduler } from "../lib/requestScheduler.js";
import { odooCall } from "../lib/odooClient.js";

function clock() {
  let time = 0;
  const waits = [];
  return { waits, now: () => time, sleep: async ms => { waits.push(ms); time += ms; } };
}
test("server queue serializes requests and releases after failure", async () => {
  const c = clock(); const q = createRequestScheduler(c);
  const order = [];
  let release;
  const first = q.run(async () => { order.push(1); await new Promise(r => { release = r; }); throw new Error("failed"); });
  const handled = assert.rejects(first, /failed/);
  const second = q.run(async () => { order.push(2); return 42; });
  await Promise.resolve(); assert.deepEqual(order, [1]);
  release(); await handled; assert.equal(await second, 42);
  assert.deepEqual(order, [1, 2]); assert.deepEqual(c.waits, [250]);
});
test("read throttling honors server cooldown with bounded retries", async () => {
  const c = clock(); const q = createRequestScheduler(c); let attempts = 0;
  assert.equal(await q.run(async () => {
    if (++attempts < 3) throw Object.assign(new Error("busy"), { status: 429, retryAfterMs: 2000 });
    return "ok";
  }, { retrySafe: true }), "ok");
  assert.deepEqual(c.waits, [2000, 2000]);
  attempts = 0;
  await assert.rejects(q.run(async () => { attempts++; throw Object.assign(new Error("busy"), {status:429}); }, {retrySafe:true}), /busy/);
  assert.equal(attempts, 3);
});
test("writes and transport failures are never replayed", async () => {
  for (const status of [429, 500, undefined]) {
    const q = createRequestScheduler(clock()); let attempts = 0;
    await assert.rejects(q.run(async () => { attempts++; throw Object.assign(new Error("uncertain"), {status}); }), /uncertain/);
    assert.equal(attempts, 1);
  }
});
test("HTTP 429 is classified even for HTML and retries only reads", async () => {
  const original = globalThis.fetch;
  try {
    for (const [route, expected] of [["mail.message/search_read", 2], ["crm.lead/create", 1]]) {
      let attempts = 0;
      globalThis.fetch = async () => ++attempts === 1
        ? {status:429, ok:false, headers:{get:()=>"2"}, text:async()=>"<html>rate limited</html>"}
        : {status:200,ok:true,text:async()=>"[]"};
      const c = clock(); const cfg = {url:"https://test.invalid",apikey:"private",requestScheduler:createRequestScheduler(c)};
      if (expected === 1) await assert.rejects(odooCall(cfg,route,{}), e => e.status===429 && e.retryAfterMs===2000);
      else { assert.deepEqual(await odooCall(cfg,route,{}), []); assert.deepEqual(c.waits,[2000]); }
      assert.equal(attempts,expected);
    }
  } finally { globalThis.fetch=original; }
});
