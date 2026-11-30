import assert from "node:assert/strict";
import test from "node:test";
import { discoverInbox, feedsFor, filterThreads, mergeThreads, readFeeds, type InboxAccount, type InboxThread } from "../app/inbox/inbox-data";
const brand={id:"one",name:"First brand",customer_id:"customer",role:"owner"};
const account:InboxAccount={id:"fb",name:"Page",provider:"facebook",asset_id:"page",status:"connected",brand,customer:"Company"};
test("combined discovery keeps accessible brands separate and reports partial failures",async()=>{
  const request=(async(_input:RequestInfo|URL,init?:RequestInit)=>{
    const {action,args}=JSON.parse(String(init?.body));
    if(action==="social_workspace_list")return Response.json({brands:[brand,{...brand,id:"failed",name:"Unavailable brand"}],customers:[{id:"customer",name:"Company"}]});
    if(args.brandId==="failed")return Response.json({error:"Access denied"},{status:403});
    return Response.json({accounts:[account,{...account,id:"yt",provider:"youtube"},{...account,id:"email",provider:"email"}]});
  }) as typeof fetch;
  const result=await discoverInbox(new AbortController().signal,request);
  assert.deepEqual(result.accounts.map(a=>a.provider).sort(),["facebook","youtube"]);
  assert.ok(result.accounts.every(a=>a.brand.id==="one"&&a.customer==="Company"));
  assert.match(result.errors[0],/Unavailable brand: Access denied/);
});
test("one feed failure does not discard successful results and paused connections are never read",async()=>{
  const feeds=feedsFor([account,{...account,id:"yt",provider:"youtube"},{...account,id:"paused",paused:1}]);
  assert.equal(feeds.filter(f=>f.account.id==="yt").length,1);assert.equal(feeds.find(f=>f.account.id==="yt")!.kind,"comment");
  const calls:string[]=[],completed=new Map<string,boolean>();
  const request=(async(_input:RequestInfo|URL,init?:RequestInit)=>{
    const {args}=JSON.parse(String(init?.body));calls.push(args.accountId);
    if(args.kind==="message")return Response.json({error:"Provider unavailable"},{status:503});
    return Response.json({threads:[],coverage:{complete:false,pages:1,gaps:["history limited"]},nextCursor:"next-page"});
  }) as typeof fetch;
  await readFeeds(feeds,new AbortController().signal,f=>{if(!f.loading)completed.set(f.key,!!f.page);},request);
  assert.ok(!calls.includes("paused"));assert.equal(completed.get("fb:message"),false);assert.equal(completed.get("fb:comment"),true);assert.equal(completed.get("yt:comment"),true);
});
test("thread merging and filters preserve account identity even when provider IDs overlap",()=>{
  const one:InboxThread={id:"same",provider_id:"same",kind:"comment",status:"new",last_inbound_at:10,account,preview:[{id:"comment",text:"Delivery question",senderName:"Alice"}]};
  const two:InboxThread={...one,account:{...account,id:"other",provider:"youtube",brand:{...brand,id:"two",name:"Second brand"}},last_inbound_at:20};
  const merged=mergeThreads([one],[two,{...one,status:"resolved"}]);assert.equal(merged.length,2);
  const filter={brand:"",account:"",channel:"",kind:"",query:""};
  assert.equal(filterThreads(merged,filter)[0].account.id,"other");
  assert.equal(filterThreads(merged,{...filter,brand:"one"})[0].status,"resolved");
  assert.equal(filterThreads(merged,{...filter,channel:"youtube",query:"alice"}).length,1);
  assert.equal(filterThreads(merged,{...filter,kind:"message"}).length,0);
  assert.equal(filterThreads([{...one,preview:[],previewComplete:true}],filter).length,0);
});
test("aborted checks cannot publish stale results",async()=>{
  const controller=new AbortController();let late=0;
  const request=(async()=>{controller.abort();return Response.json({threads:[],coverage:{complete:true,pages:1,gaps:[]}});}) as typeof fetch;
  await readFeeds(feedsFor([account]),controller.signal,f=>{if(!f.loading)late++;},request);
  assert.equal(late,0);
});
