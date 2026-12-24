import test from "node:test";
import assert from "node:assert/strict";
import { connectionChecks, dueForCheck } from "../app/connection-checks";
import { connectionStatus } from "../app/ConnectionTable";
import type { SocialConnection } from "../app/account-overview-data";

const account: SocialConnection = {
  brand: { id: "brand", role: "admin", name: "Example", customer_id: "customer" },
  provider: "facebook", id: "page", asset_id: "asset", name: "Page", status: "connected",
  capabilities: { needsValidation: true, validationState: "stale" }
};
test("only active, authorised Meta rows are rechecked at expiry", () => {
  const fresh = { ...account, capabilities: { validationState: "current", validationFreshUntil: 100 } };
  assert.ok(dueForCheck(fresh, 100));
  assert.ok(dueForCheck({...account, provider:"instagram"}, 99));
  for (const row of [fresh, {...account, paused:1}, {...account, status:"revoked"},
    {...account, expires_at:90}, {...account, provider:"linkedin"}, {...account, brand:{...account.brand,role:"viewer"}}])
    assert.equal(dueForCheck(row, 99), false);
});
test("visible brand checks run once, two at a time, and preserve genuine warnings", async () => {
  const rows = ["1","2","3"].map(id => ({ ...account, id }));
  let active = 0, peak = 0;
  const results: string[] = [];
  const run = connectionChecks(rows, new AbortController().signal, (before, after) => {
    assert.ok(rows.includes(before));
    rows[rows.indexOf(before)] = after;
    results.push(connectionStatus(after).label);
  }, async <T>(action: string, args: Record<string,unknown>) => {
    assert.equal(action, "social_account_validate");
    assert.equal(args.staleOnly,true);
    peak = Math.max(peak, ++active);
    await Promise.resolve();
    active--;
    return {...account, id:args.accountId, brand_id:"brand", capabilities:{
      validationState:"current", messages:"unavailable", comments:"available",
      messageCheck:args.accountId==="1"?"denied":"no_sample"
    }} as T;
  });
  await run("other", () => true);
  await run("", () => false);
  assert.equal(results.length, 0);
  await Promise.all([run("brand", () => true),run("", () => true)]);
  await run("", () => true);
  assert.equal(peak,2);
  assert.equal(results.length,6);
  assert.ok(results.includes("Messages blocked"));
  assert.equal(results.filter(r=>r==="Connected").length,2);
});
test("failed automatic checks show a warning and do not loop", async () => {
  const labels:string[] = [];
  const run = connectionChecks([account], new AbortController().signal, (_, row) => labels.push(connectionStatus(row).label),
    async () => { throw new Error("network"); });
  await run("",()=>true);
  await run("",()=>true);
  assert.deepEqual(labels,["Checking…","Check failed"]);
});
