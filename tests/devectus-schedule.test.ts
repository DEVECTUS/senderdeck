import test from "node:test";
import assert from "node:assert/strict";
import {fixture} from "./publishing-fixture";

const brand="48da196a-d80a-4a1a-ad1f-ae65c89f9b82";
const binding={account:"1290d059-4bfa-4c72-9d75-ccb763eaa6c8",asset:"17841473414427719"};
test("DEVECTUS only accepts schedule denial after a clean published scan",async t=>{
 const f=await fixture(t,brand,binding);
 const item=await f.prepare(["instagram_feed"]);
 f.options.denyScheduled=true;
 const r=await f.preflight(item,"instagram_feed");
 assert.equal(r.clear,true);
 assert.equal(r.complete,false);
 assert.equal(r.scheduleCoverage,"unavailable");
 assert.equal(r.requiresNativePlannerInspection,false);
 f.options.native=true;
 assert.equal((await f.preflight(item,"instagram_feed")).clear,false);
 f.options.native=false;
 f.sql.prepare("UPDATE social_publish_deliveries SET state='unknown' WHERE item_id=?").run(item.itemId);
 assert.equal((await f.preflight(item,"instagram_feed")).clear,false);
 assert.equal(f.writes.length,0);
});
test("a different Instagram connection still needs the planner",async t=>{
 const f=await fixture(t,brand);
 const item=await f.prepare(["instagram_feed"]);
 f.options.denyScheduled=true;
 assert.equal((await f.preflight(item,"instagram_feed")).clear,false);
});
