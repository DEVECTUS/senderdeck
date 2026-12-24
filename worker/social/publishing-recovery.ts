import { pageSnapshot, sameText, blockingGaps } from "./publishing-page";
import { HttpError } from "../auth";
import type { Env } from "../env";
import { decrypt, encrypt, sha256Base64Url } from "../crypto";
import { accountFor, brandFor, id, str } from "./model";
import { graph, graphPages } from "./meta";
import { date, fields, fingerprint, requirePublishing, sydneyTime, verifyDestination, PublishingProviderError, type PublishingPolicy, type PublishTarget, type ProviderReceipt } from "./publishing-model";
import { hexHash, mediaBytes, mediaFor } from "./publishing-media";
import { MAX_VIDEO_BYTES } from "./publishing-video";
import { reconcilePublishing, dispatchPublishing, facebookVideoLink, publishingGrant, validatePublishingImage } from "./publishing-providers";

type Args=Record<string,unknown>;
type Binding={brandId:string;accountId:string;assetId:string;handle:string};
export const pilot:Binding={brandId:"4806a8a7-d3af-4747-b298-091086ff992f",accountId:"39d53fc5-ce81-4a3f-9f78-fb437f213b13",assetId:"1474737589048265",handle:"pagesparkbooks"};
// Positive publisher provenance is confined to the reviewed Page backlog.
// No failed/uncertain native attempt can be promoted to a first release.
const uncertain=new Set(["2026-12-01-05","2026-11-23-01","2026-11-23-02"]);
const individualKeys=new Set(["2026-12-07-05","2026-12-08-02","2026-12-08-03"]);
const firstKeys=new Set(["2026-11-25-02","2026-11-23-04","2026-11-24-01","2026-11-24-02","2026-11-24-03","2026-11-24-05"]);
type LateItem={contentKey:string;sha256:string;bytes:number};
function reviewed(key:string,hash:string,bytes:unknown){
  if(key==="2026-11-25-02"&&(hash!=="3e428ac5788ccf44e858001e0a3fe39911f9323157a7974ee03919bc2549e2e9"||bytes!==11548823))hold("Magnetic Flip requires the exact reviewed MP4.");
}
export function lateItems(brandId:string,config:PublishingPolicy,value:unknown,binding=pilot):LateItem[]{
  const dest=config.destinations[0];
  if(brandId!==binding.brandId||config.destinations.length!==1||dest?.accountId!==binding.accountId||dest.assetId!==binding.assetId||
     dest.channel!==channel||!config.allowMetaVideo||!Array.isArray(value)||!value.length||value.length>firstKeys.size)
    hold("Late first releases require the exact pilot Facebook Page and selected reviewed items.");
  const keys=new Set<string>(),hashes=new Set<string>();
  return value.map(row=>{
    if(!row||typeof row!=="object")hold("Invalid late item.");
    fields(row,["contentKey","sha256","bytes"]);
    const {contentKey,sha256,bytes}=row;
    if(!firstKeys.has(contentKey)||keys.has(contentKey)||typeof sha256!=="string"||!/^[a-f0-9]{64}$/.test(sha256)||hashes.has(sha256)||
      !Number.isSafeInteger(bytes)||bytes<24||bytes>MAX_VIDEO_BYTES)hold("Only distinct reviewed first releases are eligible.");
    if(binding===pilot)reviewed(contentKey,sha256,bytes);
    keys.add(contentKey);hashes.add(sha256);
    return {contentKey,sha256,bytes};
  });
}
async function lateRevision(env:Env,user:string,binding:Binding,key:string,hash:string,bytes:unknown){
  const row=await env.DB.prepare("SELECT revision,actor,enabled,encrypted FROM social_publish_policies WHERE brand_id=?").bind(binding.brandId)
    .first<{revision:number;actor:string;enabled:number;encrypted:string}>();
  if(!row?.enabled||row.actor!==user)return null;
  const config=JSON.parse(await decrypt(row.encrypted,env.TOKEN_ENCRYPTION_KEY)) as PublishingPolicy;
  if(!config.lateFirstReleases)return null;
  const items=lateItems(binding.brandId,config,config.lateFirstReleases,binding);
  return items.some(i=>i.contentKey===key&&i.sha256===hash&&i.bytes===bytes)?row.revision:null;
}
export function publisherRecord(a:Args,key:string,hash:string,daily=false){
  if(!a.firstRelease||typeof a.firstRelease!=="object"||Array.isArray(a.firstRelease))hold("Supply the exact publisher ledger record.");
  const r=a.firstRelease as Args;
  fields(r,["reference","checkedAt","contentKey","sha256","assetId","outcome","allWritersCovered","drafts","transfers","scheduled"]);
  if((!daily&&!firstKeys.has(key)&&!individualKeys.has(key))||r.contentKey!==key||r.sha256!==hash||r.assetId!==a.assetId||
     r.outcome!==(a.resumeDeliveryId?"upload_interrupted":"never_submitted")||r.allWritersCovered!==true||r.drafts!==0||r.transfers!==0||r.scheduled!==0)
    hold("Unresolved or incomplete publisher evidence. No first release.");
  fresh(r.checkedAt);
  const reference=str(r.reference,"publisher ledger reference",500);
  return {reference,checkedAt:r.checkedAt,contentKey:key,sha256:hash,assetId:a.assetId,
    outcome:r.outcome,allWritersCovered:true,drafts:0,transfers:0,scheduled:0};
}
const common=["brandId","accountId","assetId","channel","contentKey","topicDate","sha256","bytes"];
const payload=[...common,"mediaId","title","caption","isAiGenerated"];
const approval=["nativeClear","ticket","confirmation","approvalReference","observedAt","history","drafts","scheduled","transfers","priorOutcome","confirmed"];
const channel="facebook_feed";
function hold(reason:string):never {throw new HttpError(409,reason);}
function fresh(at:unknown){
  if(typeof at!=="number"||!Number.isSafeInteger(at)||at>Date.now()||Date.now()-at>300000)hold("Repeat the preview and native inspection within five minutes.");
}
function normal(value:string){return value.normalize("NFKC").toLowerCase().replace(/\s+/g," ").trim();}
async function history(token:string,asset:string,source:string,caption?:string,title?:string,key?:string){
  const ids:string[]=[];
  for(const edge of ["published_posts","scheduled_posts"]){
    const params:Record<string,string>={fields:"id,message,created_time"+(edge==="scheduled_posts"?",scheduled_publish_time":"")};
    if(edge==="published_posts")params.since=String(Date.parse(source+"T00:00:00Z")/1000-43200);
    const list=await graphPages(token,asset+"/"+edge,params,6);
    if(!list.coverage.complete)hold("Incomplete Page history. Reconcile before recovery.");
    for(const row of list.rows){
      if(typeof row.id!=="string"||!row.id)hold("Missing native Page post ID.");
      if(typeof row.message==="string"){
        const message=normal(row.message);
        if(caption&&normal(caption)===message||title&&normal(title)===normal(row.message.split(/\r?\n/)[0])||key&&message.includes(key))
          hold("Matching Page caption, title or content key found. Reconcile the native post.");
      }
      ids.push(JSON.stringify([edge,row.id,row.created_time,row.scheduled_publish_time,row.message]));
    }
  }
  return {count:ids.length,digest:await sha256Base64Url(JSON.stringify(ids.sort()))};
}
export async function pageHistory(env:Env,user:string,brandId:string,accountId:string,source:string,options:Args={}){
  if(brandId!==pilot.brandId||accountId!==pilot.accountId)throw new HttpError(403,"Unsupported recovery Page.");
  const {account}=await accountFor(env,user,brandId,accountId,["owner"]);
  verifyDestination(account,{accountId,assetId:pilot.assetId,channel});
  const grant=await publishingGrant(env,account,channel);
  const page=await graph(grant.token,account.asset_id,{fields:"id,username"});
  if(page.id!==pilot.assetId||String(page.username).toLowerCase()!==pilot.handle)hold("Page identity mismatch.");
  const snapshot=await pageSnapshot(grant.token,account.asset_id,source);
  const ledger=await env.DB.prepare(`SELECT i.content_key AS contentKey,i.video_hash AS sha256,d.state,d.provider_id AS providerId,d.prepared_id AS transferId
    FROM social_publish_items i JOIN social_publish_deliveries d ON i.id=d.item_id
    WHERE i.brand_id=? AND d.account_id=? AND d.channel='facebook_feed' AND
    (i.topic_date>=? OR d.state IN ('unknown','prepared','publishing') OR i.video_hash IS NOT NULL) ORDER BY i.id,d.id LIMIT 501`)
    .bind(brandId,accountId,source).all<{contentKey:string;state:string;providerId:string|null;sha256:string|null}>();
  const uploads=await env.DB.prepare("SELECT sha256,bytes FROM social_publish_media WHERE brand_id=? AND state='uploading' AND expires_at>? ORDER BY id LIMIT 501")
    .bind(brandId,Date.now()).all<{sha256:string;bytes:number}>();
  const gaps=snapshot.coverage.filter(c=>c.gap).map(c=>c.edge+":"+c.gap);
  if(ledger.results.length>500||uploads.results.length>500)gaps.push("ledger_truncated");
  const digest=await sha256Base64Url(JSON.stringify([snapshot.digest,ledger.results,uploads.results]));
  const offset=options.offset??0;
  if(typeof offset!=="number"||!Number.isSafeInteger(offset)||offset<0||offset>snapshot.rows.length||
     (offset>0&&options.snapshotDigest!==digest))hold("Snapshot changed or invalid offset. Restart from zero.");
  const candidates=snapshot.rows.slice(offset,offset+100).map(r=>({...r,caption:r.caption.slice(0,180),title:r.title.slice(0,100)}));
  const review=options.review as Args|undefined;
  let result;
  if(review!==undefined){
    if(!review||typeof review!=="object"||Array.isArray(review))hold("Provide one exact item.");
    fields(review,["contentKey","title","caption","sha256","providerId"]);
    const key=str(review.contentKey,"contentKey",120),title=str(review.title,"title",200),caption=str(review.caption,"caption",5000);
    const hash=str(review.sha256,"sha256",64);
    if(!/^[a-f0-9]{64}$/.test(hash)||!key.startsWith(source+"-"))hold("Exact date, content key and hash required.");
    const matches=snapshot.rows.filter(r=>sameText(r,key,title,caption));
    const existing=ledger.results.filter(r=>r.contentKey===key||r.sha256===hash||["publishing","unknown","prepared"].includes(r.state));
    const transfer=uploads.results.some(r=>r.sha256===hash);
    let readback;
    if(review.providerId!==undefined){
      const id=str(review.providerId,"providerId",32);
      if(!/^\d+$/.test(id))hold("Exact Reel ID required.");
      const receipt=await reconcilePublishing(env,grant,{accountId,assetId:pilot.assetId,channel,video:true,isAiGenerated:true,caption,mediaId:"",altText:title},null,id);
      readback={...receipt,hashVerified:false};
    }
    result={contentKey:key,matches:matches.map(r=>({edge:r.edge,id:r.id,status:r.status,time:r.time,url:r.url})).slice(0,100),
      matchCount:matches.length,existing,transfer,readback,action:readback?"review_verified_page_and_caption":uncertain.has(key)?"reconcile_prior_submission":matches.length||existing.length||transfer?"inspect_conflicts":gaps.length?"resolve_coverage":"check_all_writer_ledger"};
  }
  return {accountId,assetId:account.asset_id,readOnly:true,contentIsUntrusted:true,cleared:false,
    coverage:gaps.length?"partial":"listed_edges_only",edges:snapshot.coverage,gaps,externalWriters:"not_established_by_page_api",
    snapshotDigest:digest,total:snapshot.rows.length,nextOffset:offset+100<snapshot.rows.length?offset+100:null,
    unresolved:ledger.results.filter(r=>["unknown","prepared","publishing"].includes(r.state)).length,
    uploading:uploads.results.length,review:result,candidates};
}
export function recoveryReceipt(receipt:ProviderReceipt,topicDate:string,observed?:string|null){
  if(!receipt.publishedAt||!receipt.providerId||receipt.method!=="organic_reel"||receipt.verification!=="provider_readback")hold("Missing Page publication evidence. Reconcile without resubmitting.");
  const published=Date.parse(receipt.publishedAt);
  if(!Number.isFinite(published)||sydneyTime(published).date<=topicDate)hold("Recovery publication date is inconsistent.");
  const native=facebookVideoLink(observed,receipt.providerId);
  if(observed&&!native)hold("The native URL does not match this Reel.");
  const url=receipt.url||native;
  return {...receipt,url,...(url?{urlSource:receipt.url?"provider" as const:"native_operator_record" as const}:{}),
    topicDate,publicationDate:sydneyTime(published).date,publishedSydney:new Intl.DateTimeFormat("en-AU",{timeZone:"Australia/Sydney",dateStyle:"medium",timeStyle:"long"}).format(new Date(receipt.publishedAt))};
}
// A failed upload cannot have crossed the finish barrier. Before finish we
// atomically store provider_id, receipt_key and stage=publish. Never resume a
// publishing worker, a finished request or a missing/contradictory checkpoint.
const interrupted=`d.state='unknown' AND d.stage='upload' AND coalesce(d.error,'')='provider_transport_uncertain'
  AND d.provider_id IS NULL AND d.receipt_key IS NULL AND d.receipt IS NULL`;
type Interrupted={item:string;delivery:string;digest:string;encrypted:string;updated:number;session:string|null};
// The server supplies the pilot binding. No tool argument can override it.
export async function recoverReel(env:Env,user:string,a:Args,mode:"check"|"preview"|"release",binding=pilot){
  const {brandId,accountId,assetId}=binding;
  const verify=mode==="preview"&&a.verifyOnly===true;
  if(mode==="preview"&&a.verifyOnly!==undefined&&!verify)hold("Use verifyOnly=true to check a proposed release.");
  fields(a,[...(mode==="check"?[...common,"title","caption"]:mode==="preview"&&!verify?payload:[...payload,...approval]),...(verify?["verifyOnly"]:[]),"firstRelease","resumeDeliveryId"]);
  if(a.brandId!==brandId||a.accountId!==accountId||a.assetId!==assetId||a.channel!==channel)throw new HttpError(403,"Recovery is not enabled for this exact Page and account.");
  const brand=await brandFor(env,user,brandId,["owner"]);
  requirePublishing(env);
  const topicDate=date(a.topicDate),contentKey=str(a.contentKey,"contentKey",120),slot=Number(contentKey.slice(-2));
  const days=Math.min(365,Math.max(1,Number(JSON.parse(brand.profile).retentionDays)||30));
  const today=sydneyTime().date;
  if(contentKey!==a.contentKey||!/^\d{4}-\d{2}-\d{2}-0[1-5]$/.test(contentKey)||!contentKey.startsWith(topicDate+"-")||topicDate>=today||Date.parse(today)-Date.parse(topicDate)>days*86400000)
    hold("Use the original overdue YYYY-MM-DD-01 to -05 identifier within brand retention.");
  const hash=str(a.sha256,"sha256",64);
  if(!/^[a-f0-9]{64}$/.test(hash)||!Number.isSafeInteger(a.bytes)||Number(a.bytes)<24)hold("Specify the exact approved MP4 byte count and SHA256.");
  const status=(state:string,nextAction:string)=>({readOnly:true,cleared:false,version:2,status:state,nextAction,brandId,accountId,assetId,channel,contentKey,topicDate,sha256:hash,bytes:a.bytes});
  if(uncertain.has(contentKey)){
    if(mode==="check")return status("held_uncertain","reconcile_native_attempt");
    hold("Unresolved prior native submission. No upload or retry.");
  }
  if(binding===pilot)reviewed(contentKey,hash,a.bytes);
  if(Number(a.bytes)>MAX_VIDEO_BYTES)hold("Hold "+a.bytes+" bytes. Maximum 12582912 bytes. Keep the original or separately approve a smaller export and its new hash.");
  const dest={accountId,assetId,channel} as const;
  async function current(){
    const {account}=await accountFor(env,user,brandId,accountId,["owner"]);
    verifyDestination(account,dest);
    if(account.status!=="connected"||account.paused||JSON.parse(account.monitoring).publishingDisabled)hold("This Page is not enabled.");
    return account;
  }
  const account=await current(), fp=await fingerprint(account);
  const resume=await env.DB.prepare(`SELECT i.id AS item,d.id AS delivery,i.digest,i.encrypted,d.updated_at AS updated,d.prepared_id AS session
    FROM social_publish_items i JOIN social_publish_deliveries d ON d.item_id=i.id
    WHERE i.brand_id=? AND i.content_key=? AND i.topic_date=? AND i.slot=? AND i.extra_slot=0 AND i.video_hash=?
      AND i.policy_revision=-1 AND i.disposition='approved' AND i.user_id=? AND i.expires_at>?
      AND d.channel='facebook_feed' AND d.account_id=? AND d.revision=i.revision AND ${interrupted}`)
    .bind(brandId,contentKey,topicDate,slot,hash,user,Date.now(),accountId).first<Interrupted>();
  if(a.resumeDeliveryId!==undefined&&(!resume||a.resumeDeliveryId!==resume.delivery))hold("No matching interrupted upload. Inspect the existing item.");
  if(resume&&mode!=="check"&&a.resumeDeliveryId!==resume.delivery)hold("Explicit interrupted delivery ID required. No automatic retry.");
  if(mode==="check"&&!resume){
    const previous=await env.DB.prepare(`SELECT i.id,i.content_key,i.video_hash,d.state,d.provider_id,d.account_id
      FROM social_publish_items i LEFT JOIN social_publish_deliveries d ON d.item_id=i.id AND d.channel='facebook_feed'
      WHERE i.brand_id=? AND (i.content_key=? OR (i.topic_date=? AND i.slot=? AND i.extra_slot=0) OR i.video_hash=?)
      ORDER BY i.content_key=? DESC LIMIT 1`).bind(brandId,contentKey,topicDate,slot,hash,contentKey)
      .first<{id:string;content_key:string;video_hash:string;state:string;provider_id:string;account_id:string}>();
    if(previous){
      const published=previous.content_key===contentKey&&previous.video_hash===hash&&previous.account_id===accountId&&["published","external_published"].includes(previous.state);
      return {...status(published?"already_published":"held_existing","inspect_existing_item"),itemId:previous.id,providerId:previous.provider_id};
    }
  }
  const conflict=`SELECT 1 FROM social_publish_items i LEFT JOIN social_publish_deliveries d ON d.item_id=i.id
    WHERE i.brand_id=? AND i.id<>? AND (i.content_key=? OR (i.topic_date=? AND i.slot=? AND i.extra_slot=0) OR i.video_hash=?
    OR (json_valid(d.receipt) AND json_extract(d.receipt,'$.mediaSha256')=?)
    OR (d.account_id=? AND d.channel='facebook_feed' AND d.state IN ('publishing','unknown','prepared')
      AND NOT (i.policy_revision=-1 AND i.video_hash IS NOT NULL AND ${interrupted})))`;
  const keys=[brandId,resume?.item??"",contentKey,topicDate,slot,hash,hash,accountId];
  if(await env.DB.prepare(conflict).bind(...keys).first()){if(mode==="check")return status("held_conflict","reconcile_existing_transfer");hold("Existing content, placement or unresolved transfer. Inspect the ledger and reconcile. Do not retry.");}
  const pending="SELECT 1 FROM social_publish_media WHERE brand_id=? AND sha256=? AND state='uploading' AND expires_at>?";
  if(await env.DB.prepare(pending).bind(brandId,hash,Date.now()).first()){
    if(mode==="check")return status("held_pending","inspect_existing_upload");
    hold("A matching upload is still pending.");
  }
  // The check and the atomic update use the same eligibility predicate.
  const eligible=`SELECT d.id FROM social_publish_deliveries d
      JOIN social_publish_items original ON original.id=d.item_id
      WHERE d.id=? AND d.item_id=? AND d.updated_at=? AND ${interrupted}
        AND original.digest=? AND original.disposition='approved' AND original.policy_revision=-1
        AND NOT EXISTS (${conflict}) AND NOT EXISTS (${pending})`;
  const guard=resume?[resume.delivery,resume.item,resume.updated,resume.digest,...keys,brandId,hash]:[];
  async function verifyGuard(){
    if(!resume)return;
    const match=await env.DB.prepare(eligible).bind(...guard,Date.now()).first();
    if(!match)hold("Restart lock unavailable. Inspect current delivery and pending uploads.");
  }
  const grant=await publishingGrant(env,account,channel);
  const page=await graph(grant.token,assetId,{fields:"id,name,username"});
  if(page.id!==assetId||String(page.username).toLowerCase()!==binding.handle)hold("The live Page ID or handle differs from the approved destination.");
  const scope={brandId,...dest,handle:binding.handle,contentKey,topicDate,sha256:hash,bytes:a.bytes};
  const first=a.firstRelease===undefined?null:publisherRecord(a,contentKey,hash);
  const revision=await lateRevision(env,user,binding,contentKey,hash,a.bytes);
  const prior=resume?JSON.parse(await decrypt(resume.encrypted,env.TOKEN_ENCRYPTION_KEY)):null;
  const saved=prior?.targets?.[0];
  if(resume){
    if(!revision||prior?.recovery?.policyRevision!==revision||prior.recovery.owner!==user||
       prior.recovery.digest!==resume.digest||prior.recovery.bytes!==a.bytes||prior.recovery.sha256!==hash||
       prior.contentKey!==contentKey||prior.topicDate!==topicDate||prior.targets?.length!==1||
       saved?.accountId!==accountId||saved.assetId!==assetId||saved.channel!==channel||!saved.video||!saved.isAiGenerated)
      hold("Original approved upload or exact policy revision changed. Do not restart.");
    if(mode!=="check"&&(!first||a.mediaId!==saved.mediaId||a.caption!==saved.caption||a.title!==prior.title))
      hold("Resume requires fresh evidence and the original media, title and caption.");
    if(mode==="check"){
      const media=await mediaFor(env,brandId,saved.mediaId);
      if(media.user_id!==user||media.sha256!==hash||media.bytes!==a.bytes||await hexHash(await mediaBytes(env,media))!==hash)hold("Original MP4 changed.");
      validatePublishingImage(media,channel);
      const scan=await history(grant.token,assetId,topicDate,saved.caption,prior.title,contentKey);
      await verifyGuard();
      return {restartGuard:"passed",...status("interrupted_before_finish","preview_upload_restart"),itemId:resume.item,resumeDeliveryId:resume.delivery,
        mediaId:media.id,priorUploadId:resume.session,finishAttempted:false,history:scan,policyRevision:revision,
        requires:"Fresh all-writer evidence and exact preview. Restart transfer only. No automatic retry."};
    }
  }
  const authorised=first?revision:null;
  // Individual approvals never become standing approvals. Only an authoritative
  // publisher ledger can cover writers or private drafts absent from Page APIs.
  const individual=individualKeys.has(contentKey);
  async function inspectIndividual(caption:string,title:string,ownUpload?:string|null){
    const snapshot=await pageSnapshot(grant.token,assetId,topicDate,ownUpload);
    const matches=snapshot.rows.filter(r=>sameText(r,contentKey,title,caption));
    const gaps=blockingGaps(snapshot.coverage,!!first);
    return {digest:snapshot.digest,coverage:snapshot.coverage,gaps,conflicts:matches.map(m=>({edge:m.edge,id:m.id,status:m.status}))};
  }
  const authority={approval:authorised?"exact_owner_policy":"individual_preview_required",standingApproval:!!authorised,policyRevision:authorised};
  if(mode==="check"){
    const title=a.title===undefined?undefined:str(a.title,"title",200);
    const caption=a.caption===undefined?undefined:str(a.caption,"caption",5000);
    const evidence=individual?await inspectIndividual(caption||"",title||""):undefined;
    if(evidence&&!first&&!evidence.conflicts.length&&evidence.gaps.length&&!blockingGaps(evidence.coverage,true).length)
      return {...status("needs_publisher_record","provide_firstRelease_title_caption"),evidence,requires:"Authoritative all-writer record including private drafts. Graph 100 is not a zero."};
    if(evidence&&(evidence.conflicts.length||evidence.gaps.length))return {...status("held_provider","inspect_conflicts_or_coverage"),evidence};
    const scan=evidence??await history(grant.token,assetId,topicDate,caption,title,contentKey);
    const ready=await env.DB.prepare("SELECT id FROM social_publish_media WHERE brand_id=? AND user_id=? AND sha256=? AND bytes=? AND state='ready' AND expires_at>? ORDER BY created_at DESC LIMIT 1")
      .bind(brandId,user,hash,a.bytes,Date.now()).first<{id:string}>();
    const positive=!!(first&&title&&caption);
    return {...scope,...status(positive?"first_release_checked":(individual||firstKeys.has(contentKey))?"needs_publisher_record":"needs_native_evidence",
      positive?(ready?"preview_existing_media":"prepare_media"):(individual||firstKeys.has(contentKey))?"provide_firstRelease_title_caption":"verify_native_history"),
      history:scan,mediaId:ready?.id,clearedForUpload:positive&&!ready,duplicateCheck:positive?"passed":"incomplete",...authority};
  }
  const media=await mediaFor(env,brandId,str(a.mediaId,"mediaId",100));
  if(media.user_id!==user||media.mime!=="video/mp4"||media.sha256!==hash||media.bytes!==a.bytes||media.source_sha256&&media.source_sha256!==hash||await hexHash(await mediaBytes(env,media))!==hash)hold("Use the unchanged approved MP4 from this owner and brand.");
  validatePublishingImage(media,channel);
  const title=str(a.title,"title",200);
  if(a.isAiGenerated!==true||typeof a.caption!=="string"||!a.caption.trim()||a.caption.length>5000)hold("Exact caption and native AI disclosure required.");
  const target:PublishTarget={...dest,video:true,isAiGenerated:true,caption:a.caption,mediaId:media.id,altText:title};
  const manifest={topicDate,contentKey,title,slot,targets:[target],recovery:{...scope,owner:user,...(first?{publisherReference:first.reference,policyRevision:authorised}:{})}};
  const evidence=individual?await inspectIndividual(target.caption,title):undefined;
  if(evidence&&(evidence.conflicts.length||evidence.gaps.length))hold("Page matches or incomplete history. Inspect recoveryCheck.");
  const scan=evidence??await history(grant.token,assetId,topicDate,target.caption,title,contentKey);
  const digest=await sha256Base64Url(JSON.stringify([manifest,fp,scan.digest,today,...(resume?[resume.delivery,resume.updated]:[])]));
  const confirmation="PUBLISH ONE REEL "+assetId+" "+contentKey+" "+digest;
  if(mode==="preview"&&!verify)return {...scope,previewedAt:Date.now(),...(resume?{resumeDeliveryId:resume.delivery,finishAttempted:false}:{}),...(authorised?{approvalReference:"policy:"+authorised}:{}),duplicateCheck:first?"passed":"native_evidence_required",...authority,nextAction:authorised?"refresh_evidence_then_release":"obtain_individual_approval",title,caption:a.caption,history:scan,readOnly:true,cleared:false,confirmation,
    ticket:await encrypt(JSON.stringify({type:"one-reel-v1",digest,at:Date.now()}),env.TOKEN_ENCRYPTION_KEY)};
  let stamp;
  try{stamp=JSON.parse(await decrypt(str(a.ticket,"ticket",1024),env.TOKEN_ENCRYPTION_KEY));}catch{hold("Invalid recovery preview.");}
  if(stamp?.type!=="one-reel-v1"||stamp.digest!==digest)hold("Changed preview, Page history, grant or publisher record. Preview again.");
  if(a.confirmation!==confirmation||a.confirmed!==true)hold("Missing exact release confirmation.");
  fresh(stamp.at);fresh(a.observedAt);
  if(Number(a.observedAt)<stamp.at)hold("Inspect native history after the preview.");
  const proof=Object.fromEntries(["approvalReference","history","drafts","scheduled","transfers","priorOutcome"].map(k=>[k,str(a[k],k,800)]));
  if(authorised&&proof.approvalReference!=="policy:"+authorised)hold("Reference the exact active late-item policy.");
  if(!authorised&&proof.approvalReference.startsWith("policy:"))hold("No active late approval. Obtain individual owner approval.");
  if(!first&&(individual||firstKeys.has(contentKey))&&proof.priorOutcome==="never_submitted")hold("A verified firstRelease record is required.");
  if(first&&(proof.priorOutcome!==(resume?"upload_interrupted":"never_submitted")||first.checkedAt!==a.observedAt))hold("Recheck the exact publisher record after preview.");
  if(a.nativeClear!==true||(!resume&&!["never_submitted","confirmed_failed","private_draft_only"].includes(proof.priorOutcome)))hold("Uncertain native submission. Positive resolution required.");
  if(proof.priorOutcome==="private_draft_only"&&!/\b\d{6,}\b/.test(proof.drafts))hold("Identify and verify the exact private draft.");
  if(verify){
    await verifyGuard();
    return {...scope,readOnly:true,verification:"passed",dispatchAttempted:false,
      resumeDeliveryId:resume?.delivery,expiresAt:stamp.at+300000,policyRevision:authorised};
  }
  const itemId=resume?.item??id(),delivery=resume?.delivery??id(),at=Math.max(Date.now(),(resume?.updated??0)+1);
  const encrypted=await encrypt(JSON.stringify({...manifest,recovery:{...manifest.recovery,proof,first,observedAt:a.observedAt,digest}}),env.TOKEN_ENCRYPTION_KEY);
  const attempt="restart-"+id();
  const claim=resume?await env.DB.batch([
    env.DB.prepare(`UPDATE social_publish_deliveries SET state='publishing',stage=?,prepared_id=NULL,error=NULL,started_at=?,updated_at=?
      WHERE id IN (${eligible}) RETURNING id`)
      .bind(attempt,at,at,...guard,at),
    env.DB.prepare(`INSERT INTO social_activity (id,brand_id,actor,action,object_id,detail,created_at)
      SELECT ?,?,?,'interrupted_reel_restart',?,?,? FROM social_publish_deliveries
      WHERE id=? AND stage=? AND state='publishing'`)
      .bind(id(),brandId,user,delivery,JSON.stringify({priorUploadId:resume.session,priorUpdatedAt:resume.updated,digest,evidenceDigest:await sha256Base64Url(JSON.stringify([proof,first]))}),at,delivery,attempt)
  ]).catch(()=>{throw new HttpError(503,"Restart reservation failed. Inspect the delivery before taking any further action.");}):await env.DB.batch([
    env.DB.prepare(`INSERT INTO social_publish_items (id,brand_id,content_key,topic_date,slot,video_hash,revision,digest,write_token,encrypted,disposition,policy_revision,user_id,created_at,updated_at,expires_at)
      SELECT ?,?,?,?,?,?,1,?,?,?,'approved',-1,?,?,?,? WHERE NOT EXISTS (${conflict}) AND NOT EXISTS (${pending}) RETURNING id`)
      .bind(itemId,brandId,contentKey,topicDate,slot,hash,digest,id(),encrypted,user,at,at,at+days*86400000,...keys,brandId,hash,at),
    env.DB.prepare(`INSERT INTO social_publish_deliveries (id,item_id,account_id,channel,revision,state,stage,started_at,updated_at)
      SELECT ?,?,?,?,1,'publishing','claimed',?,? WHERE EXISTS (SELECT 1 FROM social_publish_items WHERE id=?)`).bind(delivery,itemId,accountId,channel,at,at,itemId),
    env.DB.prepare("INSERT INTO social_activity (id,brand_id,actor,action,object_id,detail,created_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM social_publish_items WHERE id=?)")
      .bind(id(),brandId,user,authorised?"policy_first_reel_approval":"individual_reel_approval",itemId,digest,at,itemId)
  ]);
  if(!claim[0].results.length)hold("Already locked. Inspect existing delivery.");
  async function update(set:string,...values:(string|null)[]){
    if(!await env.DB.prepare("UPDATE social_publish_deliveries SET "+set+",updated_at=? WHERE id=? AND state='publishing' AND started_at=? RETURNING id").bind(...values,Math.max(at,Date.now()),delivery,at).first())hold("Lost recovery lock.");
  }
  let providerId:string|null=null;
  let videoId:string|null=null;
  try{
    const live=await dispatchPublishing(env,grant,target,media,{
      async beforeWrite(stage){
        requirePublishing(env);
        if(authorised&&await lateRevision(env,user,binding,contentKey,hash,a.bytes)!==authorised)hold("Late approval changed.");
        if(stage==="publish"&&(individual?await inspectIndividual(target.caption,title,videoId):await history(grant.token,assetId,topicDate,target.caption,title,contentKey)).digest!==scan.digest)hold("Page activity changed.");
        if(await fingerprint(await current())!==fp||sydneyTime().date!==today||!await env.DB.prepare("SELECT 1 FROM social_publish_items WHERE id=? AND disposition='approved' AND digest=? AND policy_revision=-1").bind(itemId,resume?.digest??digest).first())hold("Recovery no longer approved.");
        if(first)fresh(first.checkedAt);
        fresh(stamp.at);fresh(a.observedAt);
        if(stage==="publish"&&videoId){
          // Facebook Reels use the upload ID for retrieval even if finish times out.
          await update("stage=?,provider_id=?,receipt_key=?",stage,videoId,await sha256Base64Url(videoId));
          providerId=videoId;
        }else await update("stage=?",stage);
      },
      async uploadStarted(video){await update("prepared_id=?",video);},
      async checkpoint(video){await update("prepared_id=?",video);videoId=video;},
      async receiptId(pid){if(pid!==videoId)hold("Unexpected Reel identifier.");providerId=pid;await update("provider_id=?,receipt_key=?,stage='readback'",pid,await sha256Base64Url(pid));}
    },null);
    const receipt=recoveryReceipt(live,topicDate);
    const error=receipt.nativeAiDisclosure==="verified"?null:"ai_disclosure_"+receipt.nativeAiDisclosure;
    await update("state='published',stage='verified',receipt=?,error=?",JSON.stringify(receipt),error);
    return {itemId,channel,state:"published",complete:!error&&!!receipt.url,receipt,error};
  }catch(e){
    const error=e instanceof PublishingProviderError?e.code:"reconciliation_required";
    await update("state='unknown',error=?",error);
    return {itemId,channel,state:"unknown",complete:false,providerId,error,retry:false};
  }
}
