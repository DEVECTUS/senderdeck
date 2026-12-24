import assert from "node:assert/strict";
import test from "node:test";
import { encrypt } from "../worker/crypto";
import { tiktokInbox,tiktokComments,tiktokOAuth } from "../worker/social/tiktok";
import type { Env } from "../worker/env";
import type { SocialAccount } from "../worker/social/model";

test("TikTok routes owned video IDs to comments and binds subsequent pages to account and resource",async t=>{
  const env={TOKEN_ENCRYPTION_KEY:Buffer.alloc(32,3).toString("base64")} as Env;
  const account={id:"account1",asset_id:"owned",provider:"tiktok",token:await encrypt("test-token",env.TOKEN_ENCRYPTION_KEY),expires_at:Date.now()+100000,status:"connected"} as SocialAccount;
  t.mock.method(globalThis,"fetch",async(input:RequestInfo|URL,init?:RequestInit)=>{
    const url=new URL(String(input));
    assert.equal(url.origin,"https://business-api.tiktok.com");
    assert.equal(url.searchParams.get("business_id"),"owned");
    assert.equal(new Headers(init?.headers).get("Access-Token"),"test-token");
    if(url.pathname.endsWith("/video/list/"))return Response.json({code:0,data:{videos:[{item_id:"123"}],has_more:true,cursor:2}});
    assert.equal(url.searchParams.get("video_id"),"123");
    return Response.json({code:0,data:{comments:[{comment_id:"456",video_id:"123",text:"Hi",create_time:"123"}],has_more:false}});
  });
  const page=await tiktokInbox(env,account,{});
  assert.equal(page.threads[0].preview[0].text,"Hi");
  await assert.rejects(tiktokComments(env,account,"123",page.nextCursor!),/Invalid TikTok page/);
  await assert.rejects(tiktokInbox(env,{...account,id:"other"},{cursor:page.nextCursor!}),/Invalid TikTok page/);
  await assert.rejects(tiktokInbox(env,{...account,paused:1},{}),/paused/i);
  await assert.rejects(tiktokInbox(env,{...account,expires_at:1},{}),/Reconnect/);
});
test("TikTok routes require brand-owner sign-in before setup",async()=>{
  const request=new Request("https://senderdeck.devectus.com.au/oauth/social/tiktok/start?brand=unknown");
  await assert.rejects(tiktokOAuth(request,{} as Env),/sign|auth/i);
});

import { fixture } from "./publishing-fixture";
test("TikTok consent binds the brand, user, browser and one-use callback",async t=>{
  const {env,brandId,sql}=await fixture(t);
  const scope="user.info.basic,user.info.username,video.list,comment.list";
  Object.assign(env,{ALLOW_DEV_AUTH:"true",TIKTOK_APP_ID:"app",TIKTOK_APP_SECRET:"secret",TIKTOK_ACCOUNT_AUTH_URL:"https://www.tiktok.com/v2/auth/authorize/?client_key=app&response_type=code&redirect_uri=https://senderdeck.test/oauth/social/tiktok/callback&scope="+scope});
  const request=(path:string,cookie="")=>new Request("https://senderdeck.test"+path,{headers:{"x-dev-user-email":"alice",cookie}});
  const start=await tiktokOAuth(request("/oauth/social/tiktok/start?brand="+brandId),env);
  const auth=new URL(start!.headers.get("location")!);
  const cookie=start!.headers.get("set-cookie")!.split(";")[0];
  const path="/oauth/social/tiktok/callback?code=example&state="+auth.searchParams.get("state");
  const inspect=async(cookie:string)=>new URL((await tiktokOAuth(request(path,cookie),env))!.headers.get("location")!).searchParams.get("connection");
  assert.equal(await inspect(""),"expired");
  t.mock.method(globalThis,"fetch",async(input:RequestInfo|URL)=>{
    const url=new URL(String(input));
    assert.equal(url.origin,"https://business-api.tiktok.com");
    if(url.pathname.endsWith("/token/"))return Response.json({access_token:"test-token",open_id:"owned",expires_in:3600,scope});
    assert.equal(url.pathname,"/open_api/v1.3/business/get/");
    return Response.json({code:0,data:{username:"sample"}});
  });
  assert.equal(await inspect(cookie),"connected");
  assert.equal(await inspect(cookie),"expired");
  const row=sql.prepare("SELECT * FROM social_accounts WHERE provider='tiktok'").get()!;
  assert.equal(row.brand_id,brandId);
  assert.notEqual(row.token,"test-token");
});

test("TikTok partial consent cannot create a connected account",async t=>{
  const {env,brandId,sql}=await fixture(t);
  Object.assign(env,{ALLOW_DEV_AUTH:"true",TIKTOK_APP_ID:"app",TIKTOK_APP_SECRET:"secret",TIKTOK_ACCOUNT_AUTH_URL:"https://www.tiktok.com/v2/auth/authorize?client_key=app&response_type=code&redirect_uri=https://senderdeck.test/oauth/social/tiktok/callback&scope=user.info.basic,user.info.username,video.list,comment.list"});
  const request=(path:string,cookie="")=>new Request("https://senderdeck.test"+path,{headers:{"x-dev-user-email":"alice",cookie}});
  const start=(await tiktokOAuth(request("/oauth/social/tiktok/start?brand="+brandId),env))!;
  const state=new URL(start.headers.get("location")!).searchParams.get("state");
  const cookie=start.headers.get("set-cookie")!.split(";")[0];
  t.mock.method(globalThis,"fetch",async()=>Response.json({code:0,data:{access_token:"test-token",open_id:"owned",expires_in:3600,scope:"user.info.basic,user.info.username,video.list"}}));
  const result=await tiktokOAuth(request("/oauth/social/tiktok/callback?code=example&state="+state,cookie),env);
  assert.equal(new URL(result!.headers.get("location")!).searchParams.get("connection"),"permissions");
  assert.equal(sql.prepare("SELECT id FROM social_accounts WHERE provider='tiktok'").get(),undefined);
});
