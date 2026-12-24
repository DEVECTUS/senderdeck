import assert from "node:assert/strict";
import test from "node:test";
import { scopedFeeds,recentMessages,accountLabel, createFeedReader, discoverInbox, feedsFor, filterThreads, mergeThreads, readFeeds, type InboxAccount, type InboxThread } from "../app/inbox/inbox-data";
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

test("account choices identify the platform, handle and brand",()=>{
  assert.equal(accountLabel(account),"Facebook · Page · First brand");
  assert.equal(accountLabel({...account,provider:"instagram",name:"carturntableaustralia"}),"Instagram · @carturntableaustralia · First brand");
  assert.equal(accountLabel({...account,provider:"instagram",name:"@already"}),"Instagram · @already · First brand");
});

test("known failed and freshly unavailable capabilities do not block healthy feed reads",async()=>{
  const feeds=feedsFor([account,{...account,id:"failed",status:"validation_failed"},{...account,id:"limited",capabilities:{validationState:"current",messages:"unavailable",comments:"available"}}]);
  const calls:string[]=[];
  await readFeeds(feeds,new AbortController().signal,()=>{},(async(_url,init)=>{
    const {args}=JSON.parse(String(init?.body));calls.push(`${args.accountId}:${args.kind}`);
    return Response.json({threads:[],coverage:{complete:true,pages:1,gaps:[]}});
  }) as typeof fetch);
  assert.deepEqual(calls.sort(),["fb:comment","fb:message","limited:comment"]);
  assert.ok(feeds.find(f=>f.account.id==="failed")!.error);
});

test("a slow feed does not hold the next account behind a batch barrier",async()=>{
  const releases=new Map<string,()=>void>();let active=0,peak=0;
  let fifth!:()=>void;const fifthStarted=new Promise<void>(resolve=>{fifth=resolve;});
  const request=(async(_url,init)=>{
    const {args}=JSON.parse(String(init?.body));active++;peak=Math.max(peak,active);
    if(args.accountId==="5")fifth();
    await new Promise<void>(resolve=>releases.set(args.accountId,resolve));active--;
    return Response.json({threads:[],coverage:{complete:true,pages:1,gaps:[]}});
  }) as typeof fetch;
  const reader=createFeedReader(new AbortController().signal,()=>{},request);
  const done=reader.add(feedsFor(["1","2","3","4","5"].map(id=>({...account,id,provider:"youtube"}))));
  assert.equal(releases.size,4);releases.get("2")!();await fifthStarted;
  assert.ok(releases.has("5"));assert.equal(peak,4);
  for(const release of releases.values())release();await done;
});

test("account discovery publishes a ready brand before a slower brand finishes",async()=>{
  let finishSlow!:()=>void;let ready!:()=>void;const firstReady=new Promise<void>(resolve=>{ready=resolve;});
  const request=(async(_url,init)=>{
    const {action,args}=JSON.parse(String(init?.body));
    if(action==="social_workspace_list")return Response.json({brands:[brand,{...brand,id:"slow"}],customers:[]});
    if(args.brandId==="slow")await new Promise<void>(resolve=>{finishSlow=resolve;});
    return Response.json({accounts:[{...account,id:args.brandId}]});
  }) as typeof fetch;
  let slowPublished=false;
  const done=discoverInbox(new AbortController().signal,request,result=>{if(result.accounts.some(a=>a.id==="one"))ready();if(result.accounts.some(a=>a.id==="slow"))slowPublished=true;});
  await firstReady;assert.equal(slowPublished,false);finishSlow();await done;assert.equal(slowPublished,true);
});

test("only matching brands, providers and feed types load, and recent messages yield to live results",()=>{
 const row={...account,recent:[{id:"t",kind:"message",provider_id:"p",status:"new"}]};
 const rows=[row,{...row,id:"other",brand:{...brand,id:"two"}},{...row,id:"ig",provider:"instagram"}];
 const selected=scopedFeeds(rows,{brand:"one",channel:"facebook",account:"",kind:"message"});
 assert.deepEqual(selected.map(f=>f.key),["fb:message"]);
 assert.equal(recentMessages(selected).length,1);
 for(const feed of [{...selected[0],page:{threads:[],coverage:{complete:true,pages:1,gaps:[]}}},{...selected[0],blocked:true},{...selected[0],error:"denied"}])
   assert.deepEqual(recentMessages([feed]),[]);
 assert.deepEqual(scopedFeeds(rows,{brand:"",account:"ig",channel:"",kind:"comment"}).map(f=>f.key),["ig:comment"]);
});

test("retry a temporary Meta feed outage once, never a denial or quota error",async()=>{
  for(const status of [502,403,429]){
    let calls=0;
    const results:boolean[]=[];
    await readFeeds([feedsFor([account])[0]],new AbortController().signal,feed=>{
      if(!feed.loading)results.push(!!feed.page);
    },async()=>++calls===1?Response.json({error:"Meta could not be reached. No credential verdict was obtained."},{status})
      :Response.json({threads:[],coverage:{complete:true,pages:1,gaps:[]}}));
    assert.equal(calls,status===502?2:1);
    assert.deepEqual(results,[status===502]);
  }
});
