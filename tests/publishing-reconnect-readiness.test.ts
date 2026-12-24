/* eslint-disable @typescript-eslint/no-explicit-any -- Synthetic provider fixture returns channel-specific JSON. */
import assert from "node:assert/strict";
import test from "node:test";
import { fixture } from "./publishing-fixture";
import { channels, type PublishChannel } from "../worker/social/publishing-model";
import { metaPublishingCallback } from "../worker/social/publishing-meta";

for (const provider of ["facebook", "instagram"] as const) {
  test(`saving verified ${provider} publishing access keeps unrelated accounts ready`, async t => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-19T01:00:00Z") });
    const f = await fixture(t);
    for (const channel of channels) await f.scoped("social_publish_validate", { accountId: channel.split("_")[0], channel });
    const unrelatedAccounts = f.sql.prepare("SELECT * FROM social_accounts WHERE id<>? ORDER BY id").all(provider);
    const unrelatedChecks = f.sql.prepare("SELECT * FROM social_publish_checks WHERE account_id<>? ORDER BY id").all(provider);
    const target = `${provider}_feed` as PublishChannel;
    const plan = await f.scoped("social_publish_meta_start", { accountId: provider, channel: target, confirmed: true });
    const url = new URL("https://senderdeck.test/oauth/social/publishing/meta/callback");
    url.searchParams.set("state", new URL(plan.authorizationUrl).searchParams.get("state")!);
    url.searchParams.set("code", "synthetic-owner-code");
    const callback = await metaPublishingCallback(new Request(url, { headers: { "oai-authenticated-user-email": "alice" } }), f.env);
    const back=new URL(callback!.headers.get("location")!);
    assert.equal(back.pathname,"/accounts");
    assert.equal(back.searchParams.get("manage"),provider);
    const grantId = new URL(callback!.headers.get("location")!).searchParams.get("metaGrant")!;
    const beforeInspection = f.sql.prepare("SELECT * FROM social_publish_checks ORDER BY id").all();
    const inspection = await f.scoped("social_publish_meta_inspect", { grantId });
    assert.deepEqual(f.sql.prepare("SELECT * FROM social_publish_checks ORDER BY id").all(), beforeInspection);
    const saved = await f.scoped("social_publish_meta_complete", { grantId, confirmed: true, confirmation: inspection.requiredConfirmation });
    assert.equal(saved.replyPolicyChanged, false);
    assert.deepEqual(f.sql.prepare("SELECT * FROM social_accounts WHERE id<>? ORDER BY id").all(provider), unrelatedAccounts);
    assert.deepEqual(f.sql.prepare("SELECT * FROM social_publish_checks WHERE account_id<>? ORDER BY id").all(provider), unrelatedChecks);
    const caps = await f.scoped("social_publish_capabilities");
    for (const row of caps.channels) {
      const account = row.accounts[0];
      assert.equal(account.state, row.channel === `${provider}_story` ? "blocked" : "ready", row.channel);
      assert.equal(account.validationState, row.channel === `${provider}_story` ? "grant_changed" : "current", row.channel);
    }
    // A grant change must not carry an old proof to a second destination.
    await f.scoped("social_publish_validate", { accountId: provider, channel: `${provider}_story` });
    const checked = await f.scoped("social_publish_capabilities");
    assert.ok(checked.channels.every((row: any) => row.accounts[0].state === "ready"));
    t.mock.timers.tick(900000);
    const expired = await f.scoped("social_publish_capabilities");
    assert.ok(expired.channels.every((row: any) => row.accounts[0].blockers.includes("publishing_validation_required")));
    assert.ok(expired.channels.every((row: any) => row.accounts[0].validationState === "expired"));
    assert.equal(f.writes.length, 0);
  });
}

test("a failed provider validation stays blocked after refreshing saved readiness", async t => {
  const f = await fixture(t);
  await f.scoped("social_publish_validate", { accountId:"instagram", channel:"instagram_feed" });
  f.permissions.splice(f.permissions.indexOf("instagram_content_publish"),1);
  await assert.rejects(f.scoped("social_publish_validate", { accountId:"instagram", channel:"instagram_feed" }),/permission/);
  const caps = await f.scoped("social_publish_capabilities");
  const result = caps.channels.find((row:any)=>row.channel==="instagram_feed").accounts[0];
  assert.equal(result.state,"blocked");
  assert.equal(result.validationState,"failed");
  assert.ok(result.blockers.includes("publishing_validation_failed"));
  assert.equal(f.writes.length,0);
});

test("Manage toggles publishing for one account without changing its consent or monitoring",async t=>{
  const f=await fixture(t);
  const before=f.sql.prepare("SELECT token,user_token,permissions FROM social_accounts WHERE id='facebook'").get();
  await f.scoped("social_publish_access",{accountId:"facebook",enabled:false});
  await f.scoped("social_monitor_configure",{accountId:"facebook",intervalMinutes:20,enabled:false});
  for(const channel of ["facebook_feed","facebook_story"])
    await assert.rejects(f.scoped("social_publish_validate",{accountId:"facebook",channel}),/publishing_off/);
  await f.scoped("social_publish_validate",{accountId:"instagram",channel:"instagram_feed"});
  await f.scoped("social_publish_access",{accountId:"facebook",enabled:true});
  const caps=await f.scoped("social_publish_capabilities");
  for(const c of caps.channels.filter((c:any)=>c.channel.startsWith("facebook")))assert.equal(c.accounts[0].state,"ready");
  assert.deepEqual(f.sql.prepare("SELECT token,user_token,permissions FROM social_accounts WHERE id='facebook'").get(),before);
  assert.equal(f.sql.prepare("SELECT json_extract(monitoring,'$.intervalMinutes') AS n FROM social_accounts WHERE id='facebook'").get()!.n,20);
});

test("Manage approval restores this Page's feed and Story after a local opt-out",async t=>{
  const f=await fixture(t);
  await f.scoped("social_publish_access",{accountId:"facebook",enabled:false});
  const plan=await f.scoped("social_publish_meta_start",{accountId:"facebook",channel:"facebook_feed",confirmed:true});
  const url=new URL("https://senderdeck.test/oauth/social/publishing/meta/callback");
  url.searchParams.set("state",new URL(plan.authorizationUrl).searchParams.get("state")!);
  url.searchParams.set("code","synthetic-owner-code");
  const response=await metaPublishingCallback(new Request(url,{headers:{"oai-authenticated-user-email":"alice"}}),f.env);
  const grantId=new URL(response!.headers.get("location")!).searchParams.get("metaGrant");
  const inspection=await f.scoped("social_publish_meta_inspect",{grantId});
  await f.scoped("social_publish_meta_complete",{grantId,confirmed:true,confirmation:inspection.requiredConfirmation,enablePublishing:true});
  const caps=await f.scoped("social_publish_capabilities");
  for(const c of caps.channels.filter((c:any)=>c.channel.startsWith("facebook")))assert.equal(c.accounts[0].state,"ready");
});
