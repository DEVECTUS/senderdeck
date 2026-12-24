import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync,readdirSync } from "node:fs";
import test,{type TestContext} from "node:test";
import { metadata } from "../worker/social/youtube-video";
import { manageScope,youtubeOAuth,youtubeScope,youtubeInbox,youtubeHistory } from "../worker/social/youtube";
import { socialAction } from "../worker/social/service";
import { handleSocial } from "../worker/social/api";
import { capabilities } from "../worker/social/meta";
import type { SocialAccount,Thread } from "../worker/social/model";
import type { Env,D1PreparedStatement,WorkerD1Database } from "../worker/env";
const channelId="UC"+"a".repeat(22), otherChannel="UC"+"b".repeat(22);
async function fixture(t:TestContext){
  const sql=new DatabaseSync(":memory:");sql.exec("PRAGMA foreign_keys=ON");t.after(()=>sql.close());
  for(const file of readdirSync(new URL("../drizzle/",import.meta.url)).filter(f=>f.endsWith(".sql")).sort())sql.exec(readFileSync(new URL(`../drizzle/${file}`,import.meta.url),"utf8"));
  const wrap=(query:string,values:unknown[]=[]):D1PreparedStatement=>({bind:(...args)=>wrap(query,args),async first<T>(){return sql.prepare(query).get(...values as never[]) as T||null;},async all<T>(){return{success:true,results:sql.prepare(query).all(...values as never[]) as T[]};},async run<T>(){return{success:true,results:[] as T[],meta:{changes:sql.prepare(query).run(...values as never[]).changes}};}});
  const DB:WorkerD1Database={prepare:wrap,async batch<T>(statements:D1PreparedStatement[]){const out=[];for(const statement of statements)out.push(await statement.all<T>());return out;}};
  const env:Env={DB,TOKEN_ENCRYPTION_KEY:Buffer.alloc(32,8).toString("base64"),ALLOW_DEV_AUTH:"true",GOOGLE_CLIENT_ID:"google-app",GOOGLE_CLIENT_SECRET:"synthetic-secret",SOCIAL_PUBLIC_ORIGIN:"https://senderdeck.test"};
  const created=await socialAction("social_customer_create",{name:"Customer"},env,"alice") as {customerId:string};
  const brand=await socialAction("social_brand_create",{customerId:created.customerId,name:"Brand"},env,"alice") as {brandId:string};
  const request=(path:string,cookie="",user="alice")=>new Request(`https://senderdeck.test${path}`,{headers:{"x-dev-user-email":user,cookie}});
  const state={wrongOwner:false,refreshes:0,scope:youtubeScope,channelError:"",noChannel:false,tokenError:"",calls:[] as URL[]};
  t.mock.method(globalThis,"fetch",async(input:RequestInfo|URL,init?:RequestInit)=>{
    const url=new URL(String(input));state.calls.push(url);
    assert.equal(init?.redirect,"manual","Worker requests must reject redirects without forwarding credentials");
    if(url.origin==="https://oauth2.googleapis.com"){
      assert.equal(url.pathname,"/token");const params=new URLSearchParams(String(init?.body));assert.equal(params.get("client_id"),"google-app");
      if(params.get("grant_type")==="refresh_token")state.refreshes++;
      if(state.tokenError==="redirect")return Response.redirect("https://example.invalid",302);
      if(state.tokenError)return Response.json({error:state.tokenError},{status:400});
      return Response.json({access_token:"youtube-token",refresh_token:"youtube-refresh",expires_in:3600,scope:state.scope});
    }
    assert.equal(url.origin,"https://www.googleapis.com");
    if(init?.method==="POST"&&url.pathname.endsWith("/comments")){
      assert.equal(JSON.parse(String(init.body)).snippet.parentId,"comment-1");
      return Response.json({id:"reply-new",snippet:{parentId:"comment-1",authorChannelId:{value:channelId}}});
    }
    if(url.pathname.startsWith("/upload/")){
      if(init?.method==="POST")return new Response(null,{headers:{location:"https://www.googleapis.com/upload/youtube/v3/videos?upload_id=secret-session"}});
      assert.equal(init?.method,"PUT");
      if(new Headers(init.headers).get("content-range")==="bytes 0-8388607/8388610")return new Response(null,{status:308,headers:{range:"bytes=0-8388607"}});
      assert.equal(new Headers(init.headers).get("content-range"),"bytes 8388608-8388609/8388610");
      return Response.json({id:"abcdefghijk",snippet:{channelId}});
    }
    if(url.pathname.endsWith("/playlistItems"))return Response.json({items:[{contentDetails:{videoId:"abcdefghijk"}}]});
    if(url.pathname.endsWith("/videos"))return Response.json({items:[{id:"abcdefghijk",snippet:{title:"Video",channelId:state.wrongOwner?otherChannel:channelId},status:{privacyStatus:"private",uploadStatus:"processed"},statistics:{viewCount:"42"}}]});
    assert.equal(init?.method,undefined);assert.equal(new Headers(init?.headers).get("authorization"),"Bearer youtube-token");
    if(url.pathname.endsWith("/channels"))return state.channelError?Response.json({error:{errors:[{reason:state.channelError}]}},{status:403}):Response.json({items:state.noChannel?[]:[{id:channelId,contentDetails:{relatedPlaylists:{uploads:"uploads"}},snippet:{title:"Synthetic channel"}}]});
    const top={id:"comment-1",snippet:{channelId:state.wrongOwner?otherChannel:channelId,videoId:"abcdefghijk",authorChannelId:{value:"visitor"},authorDisplayName:"Viewer",textOriginal:"A question",publishedAt:"2026-11-29T01:00:00Z"}};
    if(url.pathname.endsWith("/commentThreads"))return Response.json({items:[{id:"thread-1",snippet:{channelId:state.wrongOwner?otherChannel:channelId,videoId:"abcdefghijk",totalReplyCount:1,topLevelComment:top}}],...(url.searchParams.has("allThreadsRelatedToChannelId")&&!url.searchParams.has("pageToken")?{nextPageToken:"next-page"}:{})});
    if(url.pathname.endsWith("/comments"))return Response.json({items:[{id:"reply-1",snippet:{parentId:"comment-1",authorDisplayName:"Channel",textOriginal:"A reply",publishedAt:"2026-11-29T02:00:00Z"}}]});
    throw new Error("Unexpected endpoint");
  });
  async function consent(manage=false){
    const started=await youtubeOAuth(request(`/oauth/social/youtube/start?brand=${brand.brandId}${manage?"&access=manage":""}`),env);assert.equal(started!.status,302);
    const authorization=new URL(started!.headers.get("location")!);const value=authorization.searchParams.get("state")!;
    const cookie=started!.headers.get("set-cookie")!.split(";")[0];
    return{authorization,value,cookie,path:`${new URL(authorization.searchParams.get("redirect_uri")!).pathname}?state=${encodeURIComponent(value)}&code=synthetic-code`};
  }
  async function connect(manage=false){const flow=await consent(manage);const callback=await youtubeOAuth(request(flow.path,flow.cookie),env);const grantId=new URL(callback!.headers.get("location")!).searchParams.get("grant")!;const result=await socialAction("social_youtube_select",{brandId:brand.brandId,grantId,channelId},env,"alice") as {accountId:string};return result.accountId;}
  return{sql,env,brandId:brand.brandId,request,consent,connect,state};
}
test("YouTube token exchange stops at redirects and never forwards credentials",async t=>{
  const f=await fixture(t),flow=await f.consent(true);
  f.state.tokenError="redirect";
  const callback=await youtubeOAuth(f.request(flow.path,flow.cookie),f.env);
  assert.match(callback!.headers.get("location")!,/connection=token_failed/);
  assert.deepEqual(f.state.calls.map(u=>u.hostname),["oauth2.googleapis.com"]);
});
test("YouTube management is explicit, scope-bound and independent of Gmail",async t=>{
  const f=await fixture(t),flow=await f.consent(true);
  assert.equal(flow.authorization.searchParams.get("scope"),youtubeScope+" "+manageScope);
  assert.match((await youtubeOAuth(f.request(flow.path,flow.cookie),f.env))!.headers.get("location")!,/permission_required/);
  f.state.scope=youtubeScope+" "+manageScope;
  const accountId=await f.connect(),scope={brandId:f.brandId,accountId};
  f.env.SOCIAL_PUBLISH_ENABLED="true";
  const page=await socialAction("social_youtube_videos",scope,f.env,"alice") as {videos:{views:string}[],canUpload:boolean};
  assert.equal(page.canUpload,false);assert.equal(page.videos[0].views,"42");
  f.state.wrongOwner=true;
  await assert.rejects(socialAction("social_youtube_videos",scope,f.env,"alice"),/another channel/);
  await assert.rejects(socialAction("social_youtube_videos",scope,f.env,"bob"),/not found/);
});
test("YouTube uploads enforce explicit audience, scoped chunks, pause, hosting and readback",async t=>{
  const f=await fixture(t);f.state.scope=youtubeScope+" "+manageScope;
  const accountId=await f.connect(true),scope={brandId:f.brandId,accountId};
  const data={title:"Video",description:"",size:8388610,mime:"video/mp4",visibility:"private",kids:false,synthetic:true,confirmed:true};
  assert.throws(()=>metadata({...data,kids:undefined}),/Confirm/);
  assert.throws(()=>metadata({...data,publishAt:"2000-01-01"}),/future/);
  const future=new Date(Date.now()+3600000).toISOString();
  assert.equal(metadata({...data,publishAt:future}).status.publishAt,future);
  assert.throws(()=>metadata({...data,visibility:"public",publishAt:future}),/future/);
  const send=async(session="",length=2)=>handleSocial(new Request("https://senderdeck.test/api/social/youtube/upload?brand="+f.brandId+"&account="+accountId+"&channel="+channelId,
    {method:"POST",headers:{"x-dev-user-email":"alice",origin:"https://senderdeck.test","content-type":session?"application/octet-stream":"application/json",
    "x-upload-session":session,...(session?{"content-length":String(length)}:{})},body:session?new Uint8Array(length):JSON.stringify(data)}),f.env,()=>{});
  assert.equal((await send())!.status,409);
  f.env.SOCIAL_PUBLISH_ENABLED="true";
  const start=await (await send())!.json() as {session:string};
  assert.ok(start.session);assert.doesNotMatch(start.session,/secret-session|youtube-token/);
  assert.equal((await send(start.session))!.status,400);
  const next=await (await send(start.session,8388608))!.json() as {session:string};
  assert.ok(next.session);
  await socialAction("social_account_pause",{...scope,paused:true},f.env,"alice");
  assert.equal((await send(next.session))!.status,409);
  await socialAction("social_account_pause",{...scope,paused:false},f.env,"alice");
  const result=await (await send(next.session))!.json() as {video:{visibility:string;processing:string}};
  assert.equal(result.video.visibility,"private");assert.equal(result.video.processing,"processed");
});
test("YouTube replies require reviewed published history, exact approval and one send",async t=>{
  const f=await fixture(t);f.state.scope=youtubeScope+" "+manageScope;
  const accountId=await f.connect(true),scope={brandId:f.brandId,accountId};
  f.env.SOCIAL_SEND_ENABLED="true";
  f.sql.prepare("UPDATE social_brands SET profile=json_set(profile,'$.sendEnabled',json('true'),'$.approvedReplies',json_array('Thank you')) WHERE id=?").run(f.brandId);
  const page=await socialAction("social_inbox",{...scope,kind:"comment"},f.env,"alice") as {threads:Thread[]};
  const thread={...scope,threadId:page.threads[0].id};
  const {snapshotId}=await socialAction("social_thread_read",thread,f.env,"alice") as {snapshotId:string};
  const args={...thread,snapshotId,text:"Thank you"};
  await assert.rejects(socialAction("social_draft_create",{...args,targetId:"reply-1"},f.env,"alice"),/top-level/);
  const blocked=await socialAction("social_draft_create",args,f.env,"alice") as {assessment:{sendable:boolean}};
  assert.equal(blocked.assessment.sendable,false);
  const draft=await socialAction("social_draft_create",{...args,acknowledgeHistoryGap:true},f.env,"alice") as {draftId:string;revision:string};
  const target={...thread,draftId:draft.draftId};
  const review=await socialAction("social_draft_inspect",target,f.env,"alice") as {approvalToken:string;requiredConfirmation:string};
  const send={...target,revision:draft.revision,approvalToken:review.approvalToken,confirmation:review.requiredConfirmation};
  await assert.rejects(socialAction("social_reply_send",send,f.env,"alice"),/explicit approval/);
  assert.equal((await socialAction("social_reply_send",{...send,confirmed:true},f.env,"alice") as {providerId:string}).providerId,"reply-new");
  await assert.rejects(socialAction("social_reply_send",{...send,confirmed:true},f.env,"alice"));
});
test("YouTube consent is read-only, browser/owner bound, uses PKCE and one-use state",async t=>{
  const f=await fixture(t),flow=await f.consent();
  assert.equal(flow.authorization.searchParams.get("scope"),youtubeScope);assert.equal(flow.authorization.searchParams.get("include_granted_scopes"),"false");assert.equal(flow.authorization.searchParams.get("code_challenge_method"),"S256");
  assert.match((await youtubeOAuth(f.request(flow.path),f.env))!.headers.get("location")!,/connection=browser_required/);
  assert.match((await youtubeOAuth(f.request(flow.path,flow.cookie,"bob"),f.env))!.headers.get("location")!,/connection=expired/);
  const response=await youtubeOAuth(f.request(flow.path,flow.cookie),f.env);assert.equal(response!.status,303);
  assert.ok(!response!.headers.get("location")!.includes("youtube-token"));
  assert.match((await youtubeOAuth(f.request(flow.path,flow.cookie),f.env))!.headers.get("location")!,/connection=expired/);
  assert.equal(f.sql.prepare("SELECT count(*) n FROM email_accounts").get()!.n,0);
});
test("YouTube channel selection verifies identity and never exposes credentials or transfers another brand",async t=>{
  const f=await fixture(t),flow=await f.consent();const callback=await youtubeOAuth(f.request(flow.path,flow.cookie),f.env);const grantId=new URL(callback!.headers.get("location")!).searchParams.get("grant")!;
  const args={brandId:f.brandId,grantId};
  const assets=await socialAction("social_youtube_assets",args,f.env,"alice");assert.deepEqual(assets,{channels:[{id:channelId,name:"Synthetic channel"}]});
  await assert.rejects(socialAction("social_youtube_select",{...args,channelId:otherChannel},f.env,"alice"),/not authorised/);
  const accountId=(await socialAction("social_youtube_select",{...args,channelId},f.env,"alice") as {accountId:string}).accountId;
  const list=await socialAction("social_account_list",{brandId:f.brandId},f.env,"alice");assert.doesNotMatch(JSON.stringify(list),/youtube-token|youtube-refresh|synthetic-secret/);
  f.sql.prepare("UPDATE social_accounts SET brand_id=? WHERE id=?").run(f.brandId,accountId);
  await assert.rejects(socialAction("social_youtube_assets",args,f.env,"bob"),/not found/);
  const foreign=await socialAction("social_brand_create",{customerId:(f.sql.prepare("SELECT customer_id FROM social_brands WHERE id=?").get(f.brandId)!).customer_id,name:"Other brand"},f.env,"alice") as {brandId:string};
  f.sql.prepare("UPDATE social_accounts SET brand_id=? WHERE id=?").run(foreign.brandId,accountId);
  await assert.rejects(socialAction("social_youtube_select",{...args,channelId},f.env,"alice"),/expired/);
  await assert.rejects(f.connect(),/another brand/);
});
test("YouTube comments paginate, replies are read separately and sends/paused reads fail closed",async t=>{
  const f=await fixture(t),accountId=await f.connect(),scope={brandId:f.brandId,accountId};
  const page=await socialAction("social_inbox",{...scope,kind:"comment"},f.env,"alice") as {threads:Thread[];nextCursor:string;coverage:{complete:boolean}};
  assert.equal(page.threads.length,1);assert.equal(page.coverage.complete,false);assert.ok(page.nextCursor);
  const account=f.sql.prepare("SELECT * FROM social_accounts WHERE id=?").get(accountId) as unknown as SocialAccount;
  assert.equal(capabilities(f.env,account).replyComments,false);
  const history=await youtubeHistory(f.env,account,page.threads[0]);assert.equal(history.items.length,2);assert.equal(history.items[1].parentId,"comment-1");
  await youtubeInbox(f.env,account,{cursor:page.nextCursor});assert.ok(f.state.calls.some(u=>u.searchParams.get("pageToken")==="next-page"));
  await assert.rejects(youtubeInbox(f.env,{...account,id:"different"},{cursor:page.nextCursor}),/different account/);
  await assert.rejects(socialAction("social_draft_create",{...scope,threadId:page.threads[0].id},f.env,"alice"),/read-only/);
  await assert.rejects(socialAction("social_inbox",{...scope,kind:"message"},f.env,"alice"),/not direct messages/);
  await socialAction("social_account_pause",{...scope,paused:true},f.env,"alice");await assert.rejects(socialAction("social_inbox",{...scope,kind:"comment"},f.env,"alice"),/paused/);
  f.state.wrongOwner=true;await assert.rejects(youtubeInbox(f.env,account),/does not belong/);
});
test("expired YouTube tokens refresh only this channel and insufficient consent saves no account",async t=>{
  const f=await fixture(t),accountId=await f.connect();
  f.sql.prepare("UPDATE social_accounts SET expires_at=1 WHERE id=?").run(accountId);
  await socialAction("social_inbox",{brandId:f.brandId,accountId,kind:"comment"},f.env,"alice");assert.equal(f.state.refreshes,1);
  const flow=await f.consent();f.state.scope="openid email";assert.match((await youtubeOAuth(f.request(flow.path,flow.cookie),f.env))!.headers.get("location")!,/connection=permission_required/);
  assert.equal(f.sql.prepare("SELECT count(*) n FROM social_accounts").get()!.n,1);
  const response=await handleSocial(new Request("https://senderdeck.test/api/social",{method:"POST",headers:{origin:"https://other.test","content-type":"application/json","x-dev-user-email":"alice"},body:JSON.stringify({action:"social_youtube_select",args:{brandId:f.brandId}})}),f.env,()=>{});assert.equal(response!.status,403);
});

test("callback failures identify the blocked step, retain the brand and never expose OAuth secrets",async t=>{
  const f=await fixture(t),logs:unknown[][]=[];
  t.mock.method(console,"warn",(...args:unknown[])=>logs.push(args));
  for(const [field,value,reason] of [["channelError","accessNotConfigured","api_disabled"],["channelError","youtubeSignupRequired","no_channel"],["channelError","forbidden","channel_access_denied"],["channelError","quotaExceeded","quota"],["tokenError","invalid_client","oauth_configuration"],["tokenError","invalid_grant","expired"],["noChannel",true,"no_channel"]] as const){
    f.state.channelError="";f.state.tokenError="";f.state.noChannel=false;
    f.state[field]=value as never;
    const flow=await f.consent();
    const response=await handleSocial(f.request(flow.path,flow.cookie),f.env,()=>{});
    const destination=new URL(response!.headers.get("location")!,"https://senderdeck.test");
    assert.equal(destination.searchParams.get("connection"),reason);
    assert.equal(destination.searchParams.get("brand"),f.brandId);
    assert.equal(f.sql.prepare("SELECT count(*) n FROM social_accounts").get()!.n,0);
  }
  assert.match(JSON.stringify(logs),/channel_discovery/);
  assert.match(JSON.stringify(logs),/token_exchange/);
  assert.doesNotMatch(JSON.stringify(logs),/synthetic-code|youtube-token|youtube-refresh|synthetic-secret|code_verifier/);
});


test("YouTube uses the registered Google callback while ordinary Gmail callbacks stay separate",async t=>{
  const f=await fixture(t),flow=await f.consent();
  assert.equal(flow.authorization.searchParams.get("redirect_uri"),"https://senderdeck.test/oauth/google/callback");
  assert.ok(flow.value.startsWith("youtube:"));
  assert.equal(await youtubeOAuth(f.request("/oauth/google/callback?state=ordinary-mail-state&code=mail-code"),f.env),null);
  assert.equal(await handleSocial(f.request("/oauth/google/callback?state=ordinary-mail-state&code=mail-code"),f.env,()=>{}),null);
  const response=await handleSocial(f.request(flow.path,flow.cookie),f.env,()=>{});
  assert.equal(response!.status,303);assert.match(response!.headers.get("location")!,/connect\/youtube.*grant=/);
  assert.equal(f.sql.prepare("SELECT count(*) n FROM email_accounts").get()!.n,0);
});
