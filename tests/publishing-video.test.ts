import assert from "node:assert/strict";
import test,{type TestContext} from "node:test";
import {fixture} from "./publishing-fixture";
import {hexHash,mediaFor,providerMediaUrl,servePublishingMedia} from "../worker/social/publishing-media";
import {videoSize} from "../worker/social/publishing-video";
import {tiktokVideo} from "../worker/social/tiktok-video";
import {tiktokAuthUrl} from "../worker/social/tiktok";
import {sydneyTime} from "../worker/social/publishing-model";

function num(n:number){const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;}
test("TikTok video requires separate consent, preserves ownership and checks the final post ID",async t=>{
 const {sql,brandId,env,scoped}=await fixture(t);
 const read="user.info.basic,user.info.username,video.list,comment.list";
 Object.assign(env,{TIKTOK_APP_ID:"app",TIKTOK_APP_SECRET:"fixture",TIKTOK_VIDEO_PUBLISH_SCOPE:"video.publish",
   TIKTOK_ACCOUNT_AUTH_URL:"https://www.tiktok.com/v2/auth/authorize?client_key=app&response_type=code&redirect_uri=https://senderdeck.test/oauth/social/tiktok/callback&scope="+read});
 assert.equal(tiktokAuthUrl(env,true),null);
 env.TIKTOK_ACCOUNT_AUTH_URL+=",video.publish";
 assert.equal(tiktokAuthUrl(env)?.searchParams.get("scope"),read);
 assert.equal(tiktokAuthUrl(env,true)?.searchParams.get("scope"),read+",video.publish");
 assert.equal(tiktokAuthUrl({...env,SOCIAL_PUBLISH_ENABLED:"false"},true),null);
 sql.prepare("UPDATE social_accounts SET provider='tiktok',permissions='[]' WHERE id='facebook'").run();
 const bytes=sample(),sha256=await hexHash(bytes);
 const {mediaId}=await scoped("social_publish_media_prepare",{mime:"video/mp4",bytes:bytes.length,sha256});
 await scoped("social_publish_media_chunk",{mediaId,ordinal:0,base64:bytes.toString("base64")});
 await scoped("social_publish_media_complete",{mediaId});
 const input={brandId,accountId:"facebook",assetId:"101",operation:"publish",mediaId,sha256,confirmed:true,caption:"Test",promotional:false,comments:false,ai:false};
 const call=(changes:Record<string,unknown>={})=>tiktokVideo(env,"alice",{...input,...changes});
 await assert.rejects(call(),/Reconnect/);
 sql.prepare("UPDATE social_accounts SET permissions=? WHERE id='facebook'").run(JSON.stringify(["video.publish"]));
 await assert.rejects(call({confirmed:false}),/Review/);
 await assert.rejects(call({assetId:"other"}),/Reconnect/);
 await assert.rejects(tiktokVideo(env,"outsider",input));
 let posts=0,checks=0;
 t.mock.method(globalThis,"fetch",async(url:string,init:RequestInit)=>{
   const u=new URL(url);
   assert.equal(u.origin,"https://business-api.tiktok.com");
   if(init.method==="POST"){
     posts++;
     assert.equal(u.pathname,"/open_api/v1.3/business/video/publish/");
     const data=JSON.parse(String(init.body));
     assert.equal(data.business_id,"101");
     assert.equal(data.post_info.disable_comment,true);
     assert.equal(new URL(data.video_url).origin,"https://senderdeck.test");
     if(posts===2)throw new Error("Lost response");
     return Response.json({code:0,data:{share_id:"test-share"}});
   }
   assert.equal(u.searchParams.get("publish_id"),"test-share");
   return Response.json({code:0,data:{status:"PUBLISH_COMPLETE",post_ids:checks++?["7123456789012345678"]:[]}});
 });
 assert.deepEqual(await call(),{state:"processing"});
 assert.deepEqual(await call(),{state:"existing"});
 assert.equal(posts,1);
 assert.deepEqual(await call({operation:"status"}),{state:"processing"});
 assert.deepEqual(await call({operation:"status"}),{state:"published",postId:"7123456789012345678"});
 const second=sample(1080,12),hash=await hexHash(second);
 const upload=await scoped("social_publish_media_prepare",{mime:"video/mp4",bytes:second.length,sha256:hash});
 await scoped("social_publish_media_chunk",{mediaId:upload.mediaId,ordinal:0,base64:second.toString("base64")});
 await scoped("social_publish_media_complete",{mediaId:upload.mediaId});
 const other={mediaId:upload.mediaId,sha256:hash};
 assert.deepEqual(await call(other),{state:"unknown"});
 assert.deepEqual(await call(other),{state:"existing"});
 assert.equal(posts,2);
});
function atom(type:string,...parts:Buffer[]){
 const data=Buffer.concat(parts);return Buffer.concat([num(8+data.length),Buffer.from(type),data]);
}
// Minimal ISO BMFF geometry fixture. No network or real business accounts.
function sample(width=1080,seconds=11){
 const header=Buffer.alloc(78);header.writeUInt16BE(width,24);header.writeUInt16BE(1920,26);
 function track(kind:string,entry:Buffer){
  return atom("trak",atom("mdia",atom("hdlr",Buffer.alloc(8),Buffer.from(kind)),atom("mdhd",Buffer.alloc(12),num(1000),num(seconds*1000)),atom("minf",atom("stbl",atom("stsd",num(0),num(1),entry)))));
 }
 return Buffer.concat([atom("ftyp",Buffer.from("isom0000")),atom("moov",track("vide",atom("avc1",header,atom("avcC",Buffer.alloc(8)))),track("soun",atom("mp4a",Buffer.alloc(28),atom("esds",Buffer.alloc(12))))),atom("mdat",Buffer.alloc(64))]);
}
test("rejects truncated, horizontal and overlong videos",()=>{
 assert.throws(()=>videoSize(sample().subarray(0,-1)));
 assert.throws(()=>videoSize(sample(1920)));
 assert.throws(()=>videoSize(sample(1080,61)));
 assert.deepEqual(videoSize(sample()),{width:1080,height:1920});
});
async function setup(t:TestContext,isAiGenerated=false,brandId?:string){
 t.mock.timers.enable({apis:["Date"],now:Date.parse("2026-12-13T04:30:00Z")});
 const f=await fixture(t,brandId),{scoped,destinations}=f;
 const bytes=sample(),sha256=await hexHash(bytes);
 const {mediaId}=await scoped("social_publish_media_prepare",{mime:"video/mp4",bytes:bytes.length,sha256});
 await scoped("social_publish_media_chunk",{mediaId,ordinal:0,base64:bytes.toString("base64")});
 await scoped("social_publish_media_complete",{mediaId});
 const topicDate=sydneyTime().date;
 const targets=destinations.filter(d=>d.channel!=="linkedin_feed").map(d=>({...d,caption:d.channel.endsWith("story")?"":"Example",altText:"Video description",mediaId}));
 const draft={isAiGenerated,contentKey:"video-1",topicDate,title:"Example",targets};
 await assert.rejects(scoped("social_publish_prepare",draft),/video approval/);
 const policy={timezone:"Australia/Sydney",startDate:topicDate,destinations,approvalBasis:"Fixture video policy",routineOnly:true,paidPromotion:false,allowMetaVideo:true,dailySlots:5};
 const preview=await scoped("social_publish_policy_preview",policy);
 await scoped("social_publish_policy_set",{...policy,revision:1,enabled:true,confirmed:true,confirmation:preview.requiredConfirmation});
 const item=await scoped("social_publish_prepare",{...draft,slot:2});
 return {...f,item,draft,bytes,mediaId};
}
test("separate Meta Reel and video Story receipts, idempotent dispatch and slot protection",async t=>{
 const f=await setup(t);
 await assert.rejects(f.scoped("social_publish_prepare",{...f.draft,contentKey:"duplicate",slot:3}),/already registered/);
 await assert.rejects(f.scoped("social_publish_due"),/explicit item/);
 for(const ch of ["facebook_feed","instagram_feed","facebook_story","instagram_story"] as const){
  await f.preflight(f.item,ch);
  const result=await f.release(f.item,ch);
  assert.equal(result.state,"published",JSON.stringify(result));
  assert.equal(result.receipt.method,ch.endsWith("story")?"separate_video_story":"organic_reel");
  const count=f.writes.length;await f.release(f.item,ch);assert.equal(f.writes.length,count);
 }
 assert.equal(f.writes.filter(w=>w.path==="binary").length,2);
});
test("processing resumes from the same Instagram container",async t=>{
 const f=await setup(t);
 await f.preflight(f.item,"instagram_feed");f.options.processing=true;
 assert.equal((await f.release(f.item,"instagram_feed")).state,"prepared");
 const inspect=()=>f.scoped("social_publish_inspect",{itemId:f.item.itemId,liveChannel:"instagram_feed"});
 const snapshot=await f.scoped("social_publish_inspect",{itemId:f.item.itemId});
 const writes=f.writes.length;
 assert.equal((await inspect()).containerStatus,"IN_PROGRESS");
 f.options.processing=false;
 const ready=await inspect();
 assert.equal(ready.containerStatus,"FINISHED");
 assert.equal(ready.liveReceipt,null);
 assert.equal(f.writes.length,writes);
 assert.deepEqual(await f.scoped("social_publish_inspect",{itemId:f.item.itemId}),snapshot);
 assert.equal((await f.release(f.item,"instagram_feed")).state,"published");
 assert.equal(f.writes.filter(w=>w.path==="202/media").length,1);
});
test("signed range reads and restricted Meta upload host",async t=>{
 const f=await setup(t);
 const url=await providerMediaUrl(f.env,await mediaFor(f.env,f.brandId,f.mediaId));
 const part=await servePublishingMedia(new Request(url,{headers:{Range:"bytes=0-7"}}),f.env);
 assert.equal(part?.status,206);assert.deepEqual(Buffer.from(await part!.arrayBuffer()),f.bytes.subarray(0,8));
 f.options.unsafeHost=true;await f.preflight(f.item,"facebook_feed");
 assert.equal((await f.release(f.item,"facebook_feed")).state,"failed");
 assert.ok(!f.writes.some(w=>w.path==="binary"));
});
test("a mismatched Instagram owner is uncertain and never posted twice",async t=>{
 const f=await setup(t);
 await f.preflight(f.item,"instagram_feed");
 f.options.wrongOwner=true;
 assert.equal((await f.release(f.item,"instagram_feed")).state,"unknown");
 const count=f.writes.length;
 await assert.rejects(f.release(f.item,"instagram_feed"),/uncertain/);
 assert.equal(f.writes.length,count);
 f.options.wrongOwner=false;
 const recovered=await f.scoped("social_publish_reconcile",{itemId:f.item.itemId,channel:"instagram_feed"});
 assert.equal(recovered.state,"published");assert.equal(f.writes.length,count);
});
test("video Story requires a verified Reel and the policy slot is bounded",async t=>{
 const f=await setup(t);
 await f.preflight(f.item,"facebook_story");
 await assert.rejects(f.release(f.item,"facebook_story"),/feed receipt/);
 await assert.rejects(f.scoped("social_publish_prepare",{...f.draft,slot:6}),/slot/);
 await assert.rejects(f.scoped("social_publish_prepare",{...f.draft,targets:f.draft.targets.filter(t=>t.channel==="facebook_story")}),/same approved Reel/);
});

test("five distinct daily MP4 slots survive chunk transfer without dispatch",async t=>{
 const f=await setup(t);
 for (const slot of [1,3,4,5]) {
   const bytes=Buffer.concat([sample(),atom("free",Buffer.alloc(37000,slot))]);
   const sha256=await hexHash(bytes);
   const {mediaId,chunkBytes,chunks}=await f.scoped("social_publish_media_prepare",{mime:"video/mp4",bytes:bytes.length,sha256});
   assert.equal(chunks,2);
   for (let ordinal=0;ordinal<chunks;ordinal++) {
     const base64=bytes.subarray(ordinal*chunkBytes,(ordinal+1)*chunkBytes).toString("base64");
     await f.scoped("social_publish_media_chunk",{mediaId,ordinal,base64});
   }
   assert.equal((await f.scoped("social_publish_media_complete",{mediaId})).sha256,sha256);
   const targets=f.draft.targets.map(target=>({...target,mediaId}));
   await f.scoped("social_publish_prepare",{...f.draft,contentKey:"new-"+slot,targets,slot});
 }
 const {items}=await f.scoped("social_publish_list",{topicDate:f.draft.topicDate});
 assert.deepEqual(items.map((item:{manifest:{slot?:number}})=>item.manifest.slot??1).sort(),[1,2,3,4,5]);
 assert.equal(f.writes.length,0);
});

test("AI disclosure is submitted and read back on each independent Reel and Story",async t=>{
 const f=await setup(t,true);
 for(const channel of ["facebook_feed","instagram_feed","facebook_story","instagram_story"] as const){
  await f.preflight(f.item,channel);
  const result=await f.release(f.item,channel);
  assert.equal(result.state,"published",JSON.stringify(result));
  assert.equal(result.receipt.nativeAiDisclosure,"verified");
  assert.ok(result.receipt.disclosureMediaId);
  if(channel==="facebook_story")assert.notEqual(result.receipt.disclosureMediaId,result.providerId);
 }
 assert.equal(f.writes.filter(w=>w.params.is_ai_generated==="true").length,4);
});
test("absent AI disclosure readback preserves the provider ID and prevents duplicate dispatch",async t=>{
 const f=await setup(t,true);
 await f.preflight(f.item,"instagram_feed");
 f.options.missingAi=true;
 const result=await f.release(f.item,"instagram_feed");
 assert.equal(result.state,"published");
 assert.equal(result.receipt.nativeAiDisclosure,"unverified");
 assert.ok(result.providerId);
 const count=f.writes.length;
 await f.release(f.item,"instagram_feed");
 assert.equal(f.writes.length,count);
});

test("Graph 100 on a disclosure field keeps the published Reel and never repeats it",async t=>{
 const f=await setup(t,true);
 f.options.unsupportedAi=true;
 await f.preflight(f.item,"facebook_feed");
 const result=await f.release(f.item,"facebook_feed");
 assert.equal(result.state,"published");
 assert.equal(result.receipt.nativeAiDisclosure,"unverified");
 assert.equal(result.receipt.disclosureGraphCode,100);
 assert.equal(result.error,"ai_disclosure_unverified");
 const count=f.writes.length;
 const snapshot=await f.scoped("social_publish_inspect",{itemId:f.item.itemId});
 const live=await f.scoped("social_publish_inspect",{itemId:f.item.itemId,liveChannel:"facebook_feed"});
 assert.equal(live.liveReceipt.providerId,result.providerId);
 assert.equal(live.liveReceipt.nativeAiDisclosure,"unverified");
 assert.deepEqual(await f.scoped("social_publish_inspect",{itemId:f.item.itemId}),snapshot);
 await f.release(f.item,"facebook_feed");
 await f.preflight(f.item,"facebook_story");
 await assert.rejects(f.release(f.item,"facebook_story"),/disclosure/);
 assert.equal(f.writes.length,count);
});
test("Instagram scheduled media denial preserves matches and cannot grant clearance",async t=>{
 const f=await setup(t);
 f.options.denyScheduled=true;
 f.options.native=true;
 const scan=await f.preflight(f.item,"instagram_feed");
 assert.equal(scan.unavailableCollection,"scheduled_media");
 assert.equal(scan.matches.length,1);
 assert.equal(scan.clear,false);
 await assert.rejects(f.release(f.item,"instagram_feed"),/clearance/);
 assert.equal(f.writes.length,0);
});

test("native AI evidence is exact, audited and independent of Story clearance and receipts",async t=>{
 const f=await setup(t,true);
 f.options.unsupportedAi=true;
 await f.preflight(f.item,"facebook_feed");
 const reel=await f.release(f.item,"facebook_feed");
 const snapshot=()=>f.scoped("social_publish_inspect",{itemId:f.item.itemId});
 const before=await snapshot(),writes=f.writes.length;
 const proof={itemId:f.item.itemId,digest:before.digest,accountId:"facebook",assetId:"101",providerId:reel.providerId,
  observedAt:Date.now(),reelUrl:"https://www.facebook.com/reel/"+reel.providerId,labelText:"facebook added an AI label to this content",confirmed:true};
 const record=(override={})=>f.scoped("social_publish_disclosure_record",{...proof,...override});
 for(const bad of [{confirmed:false},{providerId:"1"},{assetId:"202"},{accountId:"instagram"},{digest:"different"},
   {observedAt:Date.now()+1000},{observedAt:Date.now()-300000},{labelText:"AI content"},{reelUrl:proof.reelUrl+"2"}])
    await assert.rejects(record(bad));
 f.options.unsupportedAi=false;
 await assert.rejects(record(),/unsupported disclosure read/);
 f.options.unsupportedAi=true;
 assert.equal((await record()).recorded,true);
 assert.deepEqual(await snapshot(),before);
 assert.equal(f.writes.length,writes);
 assert.equal(f.sql.prepare("SELECT count(*) n FROM social_activity WHERE action='facebook_reel_native_ai_label'").get()!.n,1);
 await assert.rejects(f.release(f.item,"facebook_story"),/clearance/);
 t.mock.timers.tick(300001);
 await f.preflight(f.item,"facebook_story");
 await assert.rejects(f.release(f.item,"facebook_story"),/disclosure/);
 await record({observedAt:Date.now()});
 const story=await f.release(f.item,"facebook_story");
 assert.equal(story.state,"published");
 assert.equal(story.receipt.nativeAiDisclosure,"unverified");
 assert.deepEqual((await snapshot()).deliveries.find((d:{channel:string})=>d.channel==="facebook_feed"),before.deliveries.find((d:{channel:string})=>d.channel==="facebook_feed"));
});

test("read-only Story inspection matches the unique uploaded video despite a different finish ID",async t=>{
 const f=await setup(t,true);
 await f.preflight(f.item,"facebook_feed");
 await f.release(f.item,"facebook_feed");
 await f.preflight(f.item,"facebook_story");
 f.options.storyAlias=true;
 f.options.storyConflict=true;
 const result=await f.release(f.item,"facebook_story");
 assert.equal(result.state,"unknown");
 const count=f.writes.length;
 const snapshot=await f.scoped("social_publish_inspect",{itemId:f.item.itemId});
 const inspect=()=>f.scoped("social_publish_inspect",{itemId:f.item.itemId,liveChannel:"facebook_story"});
 await assert.rejects(inspect(),/conflicts/);
 const diagnostic=await f.scoped("social_publish_inspect",{itemId:f.item.itemId,liveChannel:"facebook_story",scanDate:true});
 assert.equal(diagnostic.liveReceipt,null);
 assert.equal(diagnostic.readOnly,true);
 assert.match(diagnostic.verificationError,/conflicts/);
 assert.equal(diagnostic.providerId,result.providerId);
 assert.equal(diagnostic.scan.complete,false);
 assert.equal(diagnostic.scan.stories[0].postId,"90001");
 f.options.storyConflict=false;
 f.options.storyAmbiguous=true;
 await assert.rejects(inspect(),/ambiguous/);
 f.options.storyAmbiguous=false;
 const {liveReceipt:r}=await inspect();
 assert.equal(r.storyPostId,"90001");
 assert.equal(r.expiryState,"active");
 assert.equal(r.publishedAt,"2026-12-15T00:44:38.000Z");
 assert.equal(r.providerId,result.providerId);
 assert.notEqual(r.storyPostId,r.providerId);
 assert.equal(r.storyMediaId,r.disclosureMediaId);
 assert.equal(r.nativeAiDisclosure,"verified");
 assert.equal(f.writes.length,count);
 assert.deepEqual(await f.scoped("social_publish_inspect",{itemId:f.item.itemId}),snapshot);
});

import { recoverReel } from "../worker/social/publishing-recovery";
async function recoveryFixture(t:TestContext){
 t.mock.timers.enable({apis:["Date"],now:Date.parse("2026-12-15T04:00:00Z")});
 const f=await fixture(t),{scoped,brandId,env}=f;
 f.sql.exec("DELETE FROM social_publish_policies");
 const binding={brandId,accountId:"facebook",assetId:"101",handle:"fixture"};
 const bytes=sample(1080,37.567),sha256=await hexHash(bytes);
 const {mediaId}=await scoped("social_publish_media_prepare",{mime:"video/mp4",bytes:bytes.length,sha256});
 await scoped("social_publish_media_chunk",{mediaId,ordinal:0,base64:bytes.toString("base64")});
 await scoped("social_publish_media_complete",{mediaId});
 const check={brandId,accountId:"facebook",assetId:"101",channel:"facebook_feed",contentKey:"2026-11-23-03",topicDate:"2026-11-23",bytes:bytes.length,sha256};
 const args={...check,mediaId,caption:"Exact caption 🌻",isAiGenerated:true,title:"Synthetic"};
 const run=(a:Record<string,unknown>,mode:"preview"|"release"|"check"="release")=>recoverReel(env,"alice",a,mode,binding);
 const preview=await run(args,"preview");
 assert.ok("ticket" in preview);
 const approved={...args,ticket:preview.ticket,confirmation:preview.confirmation,observedAt:Date.now(),nativeClear:true,approvalReference:"owner approval for synthetic item",priorOutcome:"private_draft_only",drafts:"verified private draft 1646750269986148",transfers:"all uploads cancelled",scheduled:"planner clear",history:"native receipt history verified",confirmed:true};
 return {...f,approved,run,check};
}
test("overdue Reel requires exact authority, reviewed bytes and fresh positive evidence",async t=>{
 const f=await recoveryFixture(t);
 const {approved:a,run,check}=f;
 const probe=await run({...check,sha256:"491cf633bce1c05da32114f88168da93769851e00f98514bb6e7a5a025e9c9ec",bytes:3900647},"check");
 assert.ok("cleared" in probe&&!probe.cleared);
 await assert.rejects(run({...check,bytes:13699474},"check"),/12582912/);
 await assert.rejects(f.scoped("social_publish_recovery_release",a),/not enabled/);
 for(const change of [{assetId:"102"},{accountId:"different"},{brandId:"other"},{channel:"facebook_story"},{topicDate:"2026-12-15"},{sha256:"a".repeat(64)},{caption:"edited"},{confirmed:false},{drafts:""},{isAiGenerated:false},{transfers:""},{ticket:"invalid"},{nativeClear:false},{priorOutcome:"unknown"}])
   await assert.rejects(run({...a,...change}));
 f.options.native=true;
 await assert.rejects(run(a),/Changed preview/);
 f.options.native=false;
 t.mock.timers.tick(300001);
 await assert.rejects(run(a),/five minutes/);
 assert.equal(f.writes.length,0);
});
test("individual recovery locks concurrent releases and reads exact Page evidence with no routine policy",async t=>{
 const f=await recoveryFixture(t);
 const results=await Promise.allSettled([f.run(f.approved),f.run(f.approved)]);
 assert.equal(results.filter(r=>r.status==="fulfilled").length,1);
 const result=results.find(r=>r.status==="fulfilled")!;
 assert.ok("receipt" in result.value);
 const r=result.value;
 assert.ok(r.receipt);
 assert.equal(r.complete,true);
 assert.match(r.receipt.publishedSydney,/15 Dec 2026/);
 assert.equal(r.receipt.nativeAiDisclosure,"verified");
 assert.match(r.receipt.url!,/facebook.com/);
 const finish=f.writes.filter(w=>w.params.upload_phase==="finish");
 assert.equal(finish.length,1);assert.equal(finish[0].params.description,f.approved.caption);
 await assert.rejects(f.run(f.approved),/Existing/);
 const item=await f.scoped("social_publish_inspect",{itemId:r.itemId});
 assert.equal(item.topicDate,"2026-11-23");
 assert.equal(item.manifest.recovery,undefined);
 assert.equal((await f.scoped("social_publish_policy_get")).enabled,false);
});
for(const failure of ["readbackFailure","unsupportedAi","unsafeHost","timeout"] as const)test("recovery blocks replay after "+failure,async t=>{
 const f=await recoveryFixture(t);f.options[failure]=true;
 const r=await f.run(f.approved);
 assert.ok("state" in r);
 assert.equal(r.complete,false);
 assert.equal(r.state,failure==="unsupportedAi"?"published":"unknown");
 if(failure==="timeout")assert.ok(r.providerId);
 if(failure==="readbackFailure"){
   f.options.readbackFailure=false;
   const result=await f.scoped("social_publish_reconcile",{itemId:r.itemId,channel:"facebook_feed"});
   assert.equal(result.state,"published");assert.match(result.receipt.publishedSydney,/15 Dec/);
 }
 const count=f.writes.length;await assert.rejects(f.run(f.approved),/Existing/);assert.equal(f.writes.length,count);
});

import {facebookVideoLink} from "../worker/social/publishing-providers";
test("Page Reel permalink resolution requires the same video and trusted origin",()=>{
 for(const link of ["//example.org/reel/123","/reel/124","https://evil.org/reel/123","/reel/123?access_token=abc","/reel/123\\bad","/other/123"])
   assert.equal(facebookVideoLink(link,"123"),null);
 assert.equal(facebookVideoLink("/pagesparkbooks/videos/123/","123"),"https://www.facebook.com/pagesparkbooks/videos/123/");
});
test("live recovery confirms publication separately from Graph 100 and preserves source date",async t=>{
 const f=await recoveryFixture(t);f.options.relativeReel=true;f.options.unsupportedAi=true;
 const r=await f.run(f.approved);assert.ok("receipt" in r&&r.receipt);
 assert.equal(r.receipt.url,"https://www.facebook.com/reel/"+r.receipt.providerId);
 assert.equal(r.receipt.publicationDate,"2026-12-15");assert.equal(r.receipt.topicDate,"2026-11-23");
 assert.equal(r.complete,false);assert.equal(r.state,"published");
});
test("exact late native evidence repairs missing URL only after independent provider verification",async t=>{
 const f=await recoveryFixture(t);f.options.missingLink=true;f.options.unsupportedAi=true;f.options.readbackFailure=true;
 const r=await f.run(f.approved);assert.ok("state" in r&&r.state==="unknown");
 const count=f.writes.length;f.options.readbackFailure=false;
 const {contentKey,topicDate,title,channel,accountId,assetId,sha256}=f.approved;
 const a={contentKey,topicDate,title,channel,accountId,assetId,mediaSha256:sha256,slot:3,providerId:r.providerId,url:"https://www.facebook.com/reel/"+r.providerId,confirmed:true,evidence:"Native fixture",publishedAt:new Date().toISOString()};
 for(const diff of [{providerId:"123"},{url:"https://www.facebook.com/reel/456"},{mediaSha256:"bad"},{publishedAt:new Date(Date.now()-1000).toISOString()},{assetId:"102"},{slot:2}]){
  await assert.rejects(f.scoped("social_publish_receipt_import",{...a,...diff}));
 }
 const preview=await f.scoped("social_publish_reconcile",{itemId:r.itemId,channel,readOnly:true});
 assert.equal(preview.readOnly,true);assert.equal(preview.storedState,"unknown");
 assert.equal((await f.scoped("social_publish_inspect",{itemId:r.itemId})).deliveries[0].state,"unknown");
 const imported=await f.scoped("social_publish_receipt_import",a);
 assert.equal(imported.receipt.urlSource,"native_operator_record");assert.equal(imported.receipt.disclosureGraphCode,100);
 const result=await f.scoped("social_publish_reconcile",{itemId:r.itemId,channel});
 assert.equal(result.receipt.url,a.url);assert.equal(result.state,"published");assert.equal(result.receipt.publicationDate,"2026-12-15");
 await assert.rejects(f.run(f.approved),/Existing/);assert.equal(f.writes.length,count);
});

import { encrypt as sealPolicy } from "../worker/crypto";
test("first release needs a fresh complete reference and exact separate policy or individual approval",async t=>{
 const f=await recoveryFixture(t);
 const {accountId,assetId,sha256,bytes}=f.check;
 const contentKey="2026-11-25-02",topicDate="2026-11-25";
 const firstRelease={reference:"all-writers-record-123",checkedAt:Date.now(),contentKey,sha256,assetId,
   outcome:"never_submitted",allWritersCovered:true,drafts:0,transfers:0,scheduled:0};
 const check={...f.check,contentKey,topicDate,title:f.approved.title,caption:f.approved.caption,firstRelease};
 for(const patch of [{transfers:1},{drafts:1},{scheduled:1},{outcome:"unknown"},{allWritersCovered:false},{checkedAt:Date.now()-300001},{sha256:"a".repeat(64)}])
   await assert.rejects(f.run({...check,firstRelease:{...firstRelease,...patch}},"check"));
 for(const key of ["2026-11-23-01","2026-11-23-02","2026-12-01-05"]){
   const held=await f.run({...check,contentKey:key,topicDate:key.slice(0,10)},"check");
   assert.ok("status" in held&&held.status==="held_uncertain");
   await assert.rejects(f.run({...f.approved,contentKey:key,topicDate:key.slice(0,10)}),/Unresolved/);
 }
 const prep=await f.scoped("social_publish_media_prepare",{mime:"video/mp4",bytes,sha256});
 const pending=await f.run(check,"check");
 assert.ok("status" in pending&&pending.status==="held_pending");
 f.sql.prepare("UPDATE social_publish_media SET expires_at=0 WHERE id=?").run(prep.mediaId);
 f.options.reelLink="https://www.facebook.com/reel/1010/";
 const initial=await f.run(check,"check");
 assert.ok("status" in initial&&"duplicateCheck" in initial&&initial.status==="first_release_checked"&&initial.duplicateCheck==="passed"&&!initial.standingApproval);
 const dest={accountId,assetId,channel:"facebook_feed"};
 const config={allowMetaVideo:true,dailySlots:5,timezone:"Australia/Sydney",startDate:"2026-12-17",destinations:[dest],approvalBasis:"routine",routineOnly:true,paidPromotion:false,lateFirstReleases:[{contentKey,sha256,bytes}]};
 f.sql.prepare("INSERT INTO social_publish_policies (brand_id,revision,enabled,encrypted,actor,updated_at) VALUES (?,2,1,?,'alice',?)").run(f.brandId,await sealPolicy(JSON.stringify(config),f.env.TOKEN_ENCRYPTION_KEY),Date.now());
 const payload={...check,mediaId:f.approved.mediaId,isAiGenerated:true};
 const preview=await f.run(payload,"preview");
 assert.ok("ticket" in preview&&preview.standingApproval&&preview.approvalReference==="policy:2");
 const release={...f.approved,...payload,priorOutcome:"never_submitted",ticket:preview.ticket,confirmation:preview.confirmation,approvalReference:"policy:2",drafts:"Publisher record, no drafts"};
 await assert.rejects(f.run({...release,firstRelease:{...firstRelease,reference:"swapped"}}),/Changed/);
 f.sql.exec("UPDATE social_publish_policies SET enabled=0");
 await assert.rejects(f.run(release),/Changed/);
 assert.equal(f.writes.length,0);
 f.sql.exec("UPDATE social_publish_policies SET enabled=1");
 f.options.binaryTimeout=true;
 const interrupted=await f.run(release);
 assert.ok("state" in interrupted&&interrupted.state==="unknown");
 assert.equal(f.writes.filter(w=>w.params.upload_phase==="finish").length,0);
 const info=await f.run(check,"check");
 assert.ok("priorUploadId" in info&&info.priorUploadId);
 assert.equal(info.finishAttempted,false);
 assert.equal(info.mediaId,payload.mediaId);
 await assert.rejects(f.run(release),/Explicit/);
 const other=await f.run({...f.check,contentKey:"2026-11-24-03",topicDate:"2026-11-24",sha256:"a".repeat(64)},"check");
 assert.ok("status" in other&&other.status==="needs_publisher_record");
 const attempt={...payload,resumeDeliveryId:info.resumeDeliveryId,firstRelease:{...firstRelease,outcome:"upload_interrupted"}};
 await assert.rejects(f.run({...attempt,caption:"altered"},"preview"),/original/);
 await assert.rejects(f.run({...attempt,resumeDeliveryId:"wrong"},"preview"),/matching/);
 f.sql.exec("UPDATE social_publish_deliveries SET stage='publish'");
 await assert.rejects(f.run(attempt,"preview"),/matching/);
 f.sql.exec("UPDATE social_publish_deliveries SET stage='upload',prepared_id=NULL");
 const restarted=await f.run(attempt,"preview");
 assert.ok("ticket" in restarted);
 f.options.binaryTimeout=false;
 const retry={...release,...attempt,ticket:restarted.ticket,confirmation:restarted.confirmation,priorOutcome:"upload_interrupted"};
 const before=f.writes.length;
 const verified=await f.run({...retry,verifyOnly:true},"preview");
 assert.ok("verification" in verified&&verified.verification==="passed"&&verified.dispatchAttempted===false);
 await assert.rejects(f.run({...retry,verifyOnly:true}),/Unsupported/);
 await assert.rejects(f.run({...retry,verifyOnly:true,confirmation:"other"},"preview"),/confirmation/);
 assert.equal(f.writes.length,before);
 const results=await Promise.allSettled([f.run(retry),f.run(retry)]);
 assert.equal(results.filter(r=>r.status==="fulfilled").length,1);
 const r=results.find(r=>r.status==="fulfilled")!.value;
 assert.ok("itemId" in r&&r.itemId===info.itemId);
 await assert.rejects(f.run(retry),/matching/);
 assert.equal(f.sql.prepare("SELECT count(*) AS n FROM social_activity WHERE action='interrupted_reel_restart'").get()?.n,1);
 assert.ok("state" in r&&r.state==="published");
 const again=await f.run(check,"check");
 assert.ok("status" in again&&again.status==="already_published");
 await assert.rejects(f.run(release),/Existing/);
 assert.equal(f.writes.filter(w=>w.params.upload_phase==="finish").length,1);
});
test("second Facebook slot recognises a prior Page post by its verified Reel permalink only",async t=>{
 const f=await setup(t,true);
 await f.preflight(f.item,"facebook_feed");
 const sent=await f.release(f.item,"facebook_feed");
 assert.equal(sent.state,"published");
 const bytes=sample(1080,12),sha256=await hexHash(bytes);
 const {mediaId}=await f.scoped("social_publish_media_prepare",{mime:"video/mp4",bytes:bytes.length,sha256});
 await f.scoped("social_publish_media_chunk",{mediaId,ordinal:0,base64:bytes.toString("base64")});
 await f.scoped("social_publish_media_complete",{mediaId});
 const next=await f.scoped("social_publish_prepare",{...f.draft,slot:3,contentKey:"distinct",targets:f.draft.targets.map(d=>({...d,mediaId}))});
 f.options.reelLink="https://www.facebook.com/reel/999999/";
 assert.equal((await f.preflight(next,"facebook_feed")).clear,false);
 f.options.reelLink="https://www.facebook.com/reel/"+sent.providerId+"/";
 assert.equal((await f.preflight(next,"facebook_feed")).clear,true);
 f.options.native=true;
 assert.equal((await f.preflight(next,"facebook_feed")).clear,false);
});

test("MCP recovery errors remain parseable and never grant a retry",async()=>{
 const {recoveryFailure}=await import("../worker/mcp");
 const {HttpError}=await import("../worker/auth");
 const response=recoveryFailure(new HttpError(409,"Stale preview"));
 assert.equal(response.isError,true);
 const payload=JSON.parse(response.content[0].text);
 assert.equal(payload.error,"Stale preview");
 assert.equal(payload.retry,false);
 assert.ok(!JSON.stringify(recoveryFailure(new Error("private database details"))).includes("private database details"));
});

test("only the configured owner can exceed daily slots and existing approvals still apply",async t=>{
 const f=await setup(t);
 const bytes=Buffer.concat([sample(),atom("free",Buffer.alloc(12,7))]);
 const {mediaId}=await f.scoped("social_publish_media_prepare",{mime:"video/mp4",bytes:bytes.length,sha256:await hexHash(bytes)});
 await f.scoped("social_publish_media_chunk",{mediaId,ordinal:0,base64:bytes.toString("base64")});
 await f.scoped("social_publish_media_complete",{mediaId});
 const extra={...f.draft,contentKey:"extra",slot:36,targets:f.draft.targets.map(target=>({...target,mediaId}))};
 f.env.SOCIAL_UNCAPPED_OWNER_ID="other";
 await assert.rejects(f.scoped("social_publish_prepare",extra),/slot/);
 f.env.SOCIAL_UNCAPPED_OWNER_ID="alice";
 assert.equal((await f.scoped("social_publish_capabilities")).uncappedDailyPosts,true);
 await assert.rejects(f.scoped("social_publish_prepare",{...extra,slot:1.5}),/slot/);
 const item=await f.scoped("social_publish_prepare",extra);
 assert.equal(item.manifest.slot,36);
 assert.equal((await f.scoped("social_publish_prepare",extra)).itemId,item.itemId);
 await assert.rejects(f.scoped("social_publish_prepare",{...extra,slot:37,contentKey:"copy"}),/already registered/);
 await assert.rejects(f.release(item,"facebook_feed"),/clearance/);
 f.sql.exec("UPDATE social_members SET role='editor' WHERE user_id='alice'");
 assert.equal((await f.scoped("social_publish_capabilities")).uncappedDailyPosts,false);
 await assert.rejects(f.release(item,"facebook_feed"),/owner/);
 f.sql.exec("UPDATE social_members SET role='owner' WHERE user_id='alice'");
 await f.preflight(item,"facebook_feed");
 assert.equal((await f.release(item,"facebook_feed")).state,"published");
 const writes=f.writes.length;
 await f.release(item,"facebook_feed");
 assert.equal(f.writes.length,writes);
});

test("exact overdue approval is per placement with fresh native evidence and separate receipts",async t=>{
 const f=await setup(t,true,"12416f01-b752-4d3e-b6fb-3c2ebf3f9f8d");
 t.mock.timers.tick(43200000);
 await assert.rejects(f.release(f.item,"facebook_feed"),/Past dates/);
 for(const channel of ["facebook_feed","instagram_feed","facebook_story","instagram_story"]){
  const args={itemId:f.item.itemId,channel,digest:f.item.digest,nativeClear:true,observedAt:Date.now(),evidence:"Fixture all writers, history, drafts, schedules and transfers clear"};
  const preview="social_publish_overdue_preview", execute="social_publish_overdue_release";
  await assert.rejects(f.scoped(preview,{...args,observedAt:Date.now()-300001}),/fresh/);
  f.options.native=true;
  await assert.rejects(f.scoped(preview,args),/Unresolved/);
  f.options.native=false;
  const p=await f.scoped(preview,args);
  await assert.rejects(f.scoped(execute,{...args,confirmed:true,confirmation:"bad"}),/Confirm/);
  const input={...args,confirmed:true,confirmation:p.requiredConfirmation};
  const r=await f.scoped(execute,input);
  assert.equal(r.state,"published",JSON.stringify(r));
  assert.equal(r.receipt.topicDate,f.draft.topicDate);
  assert.equal(r.receipt.publicationDate,sydneyTime().date);
  const count=f.writes.length;await f.scoped(execute,input);assert.equal(f.writes.length,count);
 }
});
test("a redated copy blocks overdue video",async t=>{
 const f=await setup(t,true,"12416f01-b752-4d3e-b6fb-3c2ebf3f9f8d");
 t.mock.timers.tick(43200000);
 const copy=await f.scoped("social_publish_prepare",{...f.draft,contentKey:"redate",topicDate:sydneyTime().date});
 await assert.rejects(f.scoped("social_publish_overdue_preview",{itemId:f.item.itemId,channel:"facebook_feed",digest:f.item.digest,nativeClear:true,observedAt:Date.now(),evidence:"Fixture all writers, drafts and schedules clear"}),/Same video/);
 await f.scoped("social_publish_disposition",{itemId:copy.itemId,disposition:"cancelled",confirmed:true});
 const args={itemId:f.item.itemId,channel:"facebook_feed",digest:f.item.digest,nativeClear:true,observedAt:Date.now(),evidence:"Fixture all writers, drafts and schedules clear"};
 await f.scoped("social_publish_overdue_preview",args);
 await assert.rejects(f.scoped("social_publish_overdue_preview",{...args,channel:"facebook_story"}),/matching Reel/);
 assert.equal(f.writes.length,0);
});

test("individual first release requires authoritative coverage and no standing approval",async t=>{
 const f=await recoveryFixture(t);
 f.options.unsupportedDrafts=true;
 for(const key of ["2026-12-07-05","2026-12-08-02","2026-12-08-03"]){
  const input={...f.check,contentKey:key,topicDate:key.slice(0,10),title:"Example",caption:"Reviewed"};
  const missing=await f.run(input,"check");
  assert.ok("status" in missing&&missing.status==="needs_publisher_record");
  const firstRelease={reference:"fixture-ledger",checkedAt:Date.now(),contentKey:key,sha256:f.check.sha256,assetId:"101",outcome:"never_submitted",allWritersCovered:true,drafts:0,transfers:0,scheduled:0};
  const checked=await f.run({...input,firstRelease},"check");
  assert.ok("status" in checked&&checked.status==="first_release_checked"&&"standingApproval" in checked&&!checked.standingApproval);
  await assert.rejects(f.run({...input,firstRelease:{...firstRelease,allWritersCovered:false}},"check"));
  f.options.incomplete=true;
  const partial=await f.run({...input,firstRelease},"check");
  assert.ok("status" in partial&&partial.status==="held_provider");
  f.options.incomplete=false;
 }
 assert.equal(f.writes.length,0);
});
test("page evidence follows scoped pagination and never clears gaps or a wrong Page",async t=>{
 const {pageSnapshot,sameText}=await import("../worker/social/publishing-page");
 let wrong=false;
 t.mock.method(globalThis,"fetch",async (req:Request|string|URL)=>{
  const u=new URL(req instanceof Request?req.url:req);
  if(u.pathname.endsWith("/videos")){
   if(!u.searchParams.has("after"))return Response.json({data:[],paging:{next:u.origin+u.pathname.replace("/101/",wrong?"/999/":"/101/")+"?after=b"}});
   return Response.json({data:[{id:"333",description:"Exact   caption",created_time:"2026-12-09T01:00:00Z",published:false,status:{video_status:"processing"}}]});
  }
  return Response.json({data:[]});
 });
 const scan=()=>pageSnapshot("synthetic","101","2026-12-07");
 const r=await scan();assert.equal(r.digest,(await scan()).digest);
 assert.equal(r.rows.length,1);assert.equal(r.rows[0].status,"unpublished");
 assert.ok(sameText(r.rows[0],"key","Other","exact caption"));
 assert.ok(!sameText(r.rows[0],"key","Other","caption"));
 wrong=true;assert.ok((await scan()).coverage.some(c=>c.gap==="pagination_scope_changed"));
});

test("all-writer ledger can cover only an unsupported private draft edge",async()=>{
 const {blockingGaps}=await import("../worker/social/publishing-page");
 const unsupported={edge:"promotable_posts",gap:"graph_100",pages:0};
 const gaps=[unsupported,{...unsupported,pages:1},{...unsupported,edge:"scheduled_posts"},{...unsupported,edge:"videos"},{...unsupported,gap:"read_failed"}];
 assert.deepEqual(blockingGaps(gaps,false),gaps);
 assert.deepEqual(blockingGaps(gaps,true),gaps.slice(1));
});

async function linkedinFixture(t:TestContext){
 t.mock.timers.enable({apis:["Date"],now:Date.parse("2026-12-13T04:30:00Z")});
 const f=await fixture(t),{scoped,destinations}=f;
 const bytes=sample(),sha256=await hexHash(bytes);
 const {mediaId}=await scoped("social_publish_media_prepare",{mime:"video/mp4",bytes:bytes.length,sha256});
 await scoped("social_publish_media_chunk",{mediaId,ordinal:0,base64:bytes.toString("base64")});
 await scoped("social_publish_media_complete",{mediaId});
 const topicDate=sydneyTime().date,thumbnailMediaId=await f.upload();
 const draft={contentKey:"li-video",topicDate,title:"Company video",targets:[{...destinations.find(d=>d.channel==="linkedin_feed"),caption:"Approved video",altText:"Artwork",mediaId,thumbnailMediaId}]};
 await assert.rejects(scoped("social_publish_prepare",draft),/video approval/);
 const policy={timezone:"Australia/Sydney",startDate:topicDate,destinations,approvalBasis:"Approved synthetic LinkedIn video",routineOnly:true,paidPromotion:false,allowLinkedInVideo:true};
 const preview=await scoped("social_publish_policy_preview",policy);
 await scoped("social_publish_policy_set",{...policy,revision:1,enabled:true,confirmed:true,confirmation:preview.requiredConfirmation});
 await assert.rejects(scoped("social_publish_prepare",{...draft,isAiGenerated:true}),/disclosure/);
 const item=await scoped("social_publish_prepare",draft);
 await f.preflight(item,"linkedin_feed");
 return {...f,item,send:()=>f.release(item,"linkedin_feed")};
}
test("LinkedIn company video resumes, binds artwork, verifies post, and never reposts",async t=>{
 const f=await linkedinFixture(t);f.options.processing=true;
 const processing=await f.send();assert.equal(processing.state,"prepared",JSON.stringify(processing));
 f.options.processing=false;
 const r=await f.send();assert.equal(r.state,"published",JSON.stringify(r));
 assert.equal(r.receipt.videoUrn,"urn:li:video:demo");
 assert.equal(r.receipt.thumbnailStatus,"submitted_preview_available");
 assert.equal(f.writes.find(w=>w.path.endsWith("/cover"))?.params.kind,"STILLIMAGE");
 assert.deepEqual(f.writes.find(w=>w.params.finalizeUploadRequest)?.params.finalizeUploadRequest.uploadedPartIds,["/dms-uploads/part1","/dms-uploads/part2"]);
 const n=f.writes.length;await f.send();assert.equal(f.writes.length,n);
});
for(const key of ["wrongOwner","noThumbnail","unsafeHost","duplicateVideo","wrongVideo"] as const)test("LinkedIn video holds "+key,async t=>{
 const f=await linkedinFixture(t);f.options[key]=true;
 const result=await f.send();
 assert.equal(result.state,key==="wrongVideo"?"unknown":"failed");
 assert.equal(f.writes.filter(w=>w.path==="/rest/posts").length,key==="wrongVideo"?1:0);
 if(key==="wrongVideo")await assert.rejects(f.send(),/uncertain/);
});
