import assert from "node:assert/strict";
import test from "node:test";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import FeedCheck,{feedStatus} from "../app/inbox/FeedCheck";
import type {Feed} from "../app/inbox/inbox-data";
const feed:Feed={key:"page:comment",kind:"comment",account:{id:"page",name:"Car Turntable",provider:"facebook",asset_id:"page",status:"connected",paused:0,customer:"Car Turntable Pty Ltd",brand:{id:"brand",name:"Car Turntable",customer_id:"customer",role:"owner"}},page:{threads:[],coverage:{complete:false,pages:1,gaps:["provider_root_order_is_not_a_complete_recent_comment_search"]},ordering:"Technical ordering details",nextCursor:"more"}};
test("account rows show platform and short status with diagnostics collapsed and no stray zero",()=>{
  const html=renderToStaticMarkup(createElement(FeedCheck,{feed,busy:false,onMore(){},onRetry(){}}));
  assert.match(html,/Facebook · Car Turntable/);assert.match(html,/Loaded · more available/);
  assert.match(html,/<details><summary>Details<\/summary>/);assert.doesNotMatch(html,/<details open/);
  assert.ok(html.indexOf("provider root order")>html.indexOf("<summary>Details</summary>"));
  assert.doesNotMatch(html,/>0</);assert.match(html,/>Load more</);
});
test("paused and failed accounts use compact visible statuses",()=>{
  assert.equal(feedStatus({...feed,account:{...feed.account,paused:1}}),"Paused");
  assert.equal(feedStatus({...feed,loading:true}),"Checking…");
  assert.equal(feedStatus({...feed,error:"Token does not belong to configured app",blocked:true}),"Access unavailable");
  assert.equal(feedStatus({...feed,error:"Provider timeout"}),"Check failed");
});
