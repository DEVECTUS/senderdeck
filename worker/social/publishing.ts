import { pageSnapshot, sameText, blockingGaps } from "./publishing-page";
import { uncappedOwner, itemSlot, slotPair } from "./publishing-limits";
import { lateItems, recoverReel, recoveryReceipt, pageHistory, pilot, publisherRecord } from "./publishing-recovery";
import { storePublishingCheck as storeCheck, publishingValidationLifetime, publishingCheckState } from "./publishing-checks";
import {metaPublishingAction} from "./publishing-meta";
import { HttpError } from "../auth";
import type { Env } from "../env";
import { decrypt, encrypt, sha256Base64Url } from "../crypto";
import { accountFor, admins, audit, brandFor, editors, id, str, type SocialAccount, type Role } from "./model";
import { channels, channel, date, destination, fields, array, fingerprint, isStory, providerFor, releaseDate, requirePublishing, sydneyTime, verifyDestination, PublishingProviderError, type Destination, type PublishChannel, type PublishItem, type PublishManifest, type PublishingPolicy, type PublishTarget, type Delivery, type ProviderReceipt } from "./publishing-model";
import { mediaAction, mediaFor } from "./publishing-media";
import { inspectStoryIds, instagramContainerStatus, dispatchPublishing, localPublishBlockers, publishingGrant, reconcilePublishing, scanPublishingDate, validatePublishingImage } from "./publishing-providers";
import { linkedInPublishingAction } from "./publishing-linkedin";
import { importPublishingReceipt } from "./publishing-receipts";

type Args=Record<string,unknown>;
interface PolicyRow {brand_id:string;revision:number;enabled:number;encrypted:string;actor:string;updated_at:number}
interface Check {fingerprint:string;evidence:string;checked_at:number;expires_at:number}
async function policy(env:Env,brandId:string) {const row=await env.DB.prepare("SELECT * FROM social_publish_policies WHERE brand_id=?").bind(brandId).first<PolicyRow>();return row?{...row,config:JSON.parse(await decrypt(row.encrypted,env.TOKEN_ENCRYPTION_KEY)) as PublishingPolicy}:null;}
async function itemFor(env:Env,user:string,brandId:string,itemId:string,roles:Role[]|null=editors) {await brandFor(env,user,brandId,roles===null?undefined:roles);const row=await env.DB.prepare("SELECT * FROM social_publish_items WHERE id=? AND brand_id=? AND (expires_at>? OR EXISTS (SELECT 1 FROM social_publish_deliveries d WHERE d.item_id=social_publish_items.id AND d.state IN ('publishing','unknown')))").bind(itemId,brandId,Date.now()).first<PublishItem>();if(!row)throw new HttpError(404,"Publishing item is missing or expired in the selected brand.");return row;}
async function manifestFor(env:Env,row:PublishItem){return JSON.parse(await decrypt(row.encrypted,env.TOKEN_ENCRYPTION_KEY)) as PublishManifest;}
async function deliveries(env:Env,itemId:string){return (await env.DB.prepare("SELECT * FROM social_publish_deliveries WHERE item_id=? ORDER BY channel").bind(itemId).all<Delivery>()).results;}
function safeDelivery(row:Delivery){return {deliveryId:row.id,channel:row.channel,accountId:row.account_id,state:row.state,stage:row.stage,providerId:row.provider_id,receipt:row.receipt?JSON.parse(row.receipt):null,error:row.error,startedAt:row.started_at,updatedAt:row.updated_at};}
async function summary(env:Env,row:PublishItem){const manifest=await manifestFor(env,row);Reflect.deleteProperty(manifest,"recovery");return {itemId:row.id,contentKey:row.content_key,topicDate:row.topic_date,revision:row.revision,digest:row.digest,disposition:row.disposition,policyRevision:row.policy_revision,manifest,deliveries:(await deliveries(env,row.id)).map(safeDelivery),schedule:"Content planning and scheduling belong to the caller. SenderDeck dispatches only on an explicit authorised call and records delivery results; saving this payload installs no timer."};}
function matches(binding:Destination,target:Destination){return binding.channel===target.channel&&binding.assetId===target.assetId&&(binding.accountId===null||binding.accountId===target.accountId);}
async function parsePolicy(env:Env,user:string,brandId:string,a:Args):Promise<PublishingPolicy>{
  if(a.timezone!=="Australia/Sydney"||a.routineOnly!==true||a.paidPromotion!==false)throw new HttpError(400,"This policy permits routine organic posts only, with no paid promotion.");
  const bindings=array(a.destinations,"destinations").map(raw=>{fields(raw,["channel","accountId","assetId"]);return destination(raw);});
  if(new Set(bindings.map(b=>b.channel)).size!==bindings.length)throw new HttpError(400,"Choose one exact destination per channel.");
  for(const binding of bindings){if(!/^\d{1,32}$/.test(binding.assetId))throw new HttpError(400,"Use the exact provider asset ID.");if(binding.accountId){const {account}=await accountFor(env,user,brandId,binding.accountId,admins);verifyDestination(account,binding);}}
  const dailySlots=Number(a.dailySlots??1);
  if(!Number.isInteger(dailySlots)||dailySlots<1||dailySlots>5||dailySlots>1&&a.allowMetaVideo!==true&&a.allowLinkedInVideo!==true)throw new HttpError(400,"Additional slots require explicit video approval.");
  return {...(a.allowLinkedInVideo===true?{allowLinkedInVideo:true,dailySlots}:{}),...(a.allowMetaVideo===true?{allowMetaVideo:true,dailySlots}:{}),timezone:"Australia/Sydney",startDate:date(a.startDate),destinations:bindings,approvalBasis:str(a.approvalBasis,"approvalBasis",1500),routineOnly:true,paidPromotion:false};
}

const carTurntable = "12416f01-b752-4d3e-b6fb-3c2ebf3f9f8d";
type Exception = {day:string; observedAt:number; hash:string; updatedAt:number;fingerprint:string};

async function noSibling(env:Env,row:PublishItem,hash:string) {
  const duplicate=await env.DB.prepare(`SELECT i.id FROM social_publish_items i
    LEFT JOIN social_publish_deliveries d ON d.item_id=i.id
    WHERE i.brand_id=? AND i.id<>? AND (i.video_hash=? OR json_extract(d.receipt,'$.mediaSha256')=?)
    AND (i.disposition<>'cancelled' OR d.state<>'pending' OR d.started_at IS NOT NULL
      OR d.provider_id IS NOT NULL OR d.prepared_id IS NOT NULL) LIMIT 1`)
    .bind(row.brand_id,row.id,hash,hash).first<{id:string}>();
  if(duplicate)throw new HttpError(409,"Same video on another item. Reconcile first: "+duplicate.id);
}
async function checkException(env:Env,user:string,row:PublishItem,proof:Exception){
  await brandFor(env,user,row.brand_id,["owner"]);
  if(row.brand_id!==carTurntable || row.topic_date>=proof.day || sydneyTime().date!==proof.day ||
     proof.observedAt>Date.now() || Date.now()-proof.observedAt>300000)
    throw new HttpError(409,"Past item and fresh native checks required.");
  await noSibling(env,row,proof.hash);
}
function receiptDates(receipt:ProviderReceipt,row:PublishItem){
  if(row.brand_id===carTurntable && receipt.publishedAt){
    receipt.topicDate=row.topic_date;
    receipt.publicationDate=sydneyTime(Date.parse(receipt.publishedAt)).date;
  }
}
async function assertApproval(env:Env,user:string,row:PublishItem,target:PublishTarget,proof?:Exception,observation=false){
  const current=await itemFor(env,user,row.brand_id,row.id);const approved=await policy(env,row.brand_id);
  const extra = itemSlot(current) > (approved?.config.dailySlots??1) || (itemSlot(current)>1 && !target.video);
  if(extra && (current.user_id!==user || !uncappedOwner(env,user,await brandFor(env,user,current.brand_id,editors))))throw new HttpError(409,"Additional posts require the authorised brand owner.");
  if(current.disposition!=="approved"||current.digest!==row.digest||current.revision!==row.revision||!approved?.enabled||approved.revision!==row.policy_revision||target.video&&!(target.channel==="linkedin_feed"?approved.config.allowLinkedInVideo:approved.config.allowMetaVideo)||!approved.config.destinations.some(b=>matches(b,target)))throw new HttpError(409,"Publication is cancelled, declined, changed or outside the current standing approval.");
  await brandFor(env,approved.actor,row.brand_id,admins);if(proof)await checkException(env,user,current,proof);else if(observation && row.brand_id===carTurntable && row.topic_date<sydneyTime().date)await brandFor(env,user,row.brand_id,['owner']);else releaseDate(row.topic_date);requirePublishing(env);
  if(!target.accountId)throw new HttpError(409,"This destination has no connected SenderDeck account.");
  const {account}=await accountFor(env,user,row.brand_id,target.accountId,editors);verifyDestination(account,target);return account;
}

async function clearance(env:Env,account:SocialAccount,row:PublishItem,channelName:PublishChannel){const check=await env.DB.prepare("SELECT * FROM social_publish_checks WHERE account_id=? AND channel=? AND expires_at>? AND checked_at<=?").bind(account.id,channelName,Date.now(),Date.now()).first<Check>();const evidence=check?JSON.parse(check.evidence) as {kind?:string;itemId?:string;digest?:string;clear?:boolean;publisherCheckedAt?:number}:null;if((evidence?.publisherCheckedAt!==undefined&&Date.now()-evidence.publisherCheckedAt>300000)||!check||check.fingerprint!==await fingerprint(account)||!evidence?.clear||evidence.itemId!==row.id||evidence.digest!==row.digest||!["preflight","native_clearance"].includes(evidence.kind||""))throw new HttpError(409,"Fresh destination-specific duplicate clearance is required. Check published, scheduled and active Story state; do not assume absence from incomplete results.");}
async function ledgerFor(env:Env,row:PublishItem,target:Pick<PublishTarget,"channel">){const delivery=await env.DB.prepare("SELECT * FROM social_publish_deliveries WHERE item_id=? AND channel=?").bind(row.id,target.channel).first<Delivery>();if(!delivery)throw new HttpError(409,"The destination ledger is missing.");return delivery;}
function disclosureWarning(receipt:ProviderReceipt) {
  return receipt.nativeAiDisclosure && receipt.nativeAiDisclosure!=="verified" ? "ai_disclosure_"+receipt.nativeAiDisclosure : null;
}
async function mark(env:Env,delivery:Delivery,state:string,stage:string,error:string|null){await env.DB.prepare("UPDATE social_publish_deliveries SET state=?,stage=?,error=?,updated_at=? WHERE id=?").bind(state,stage,error,Date.now(),delivery.id).run();}
const labelAction="facebook_reel_native_ai_label";
const labelLifetime=300000;
function disclosureContext(row:PublishItem,manifest:PublishManifest,feed:Delivery,story:Delivery,account:SocialAccount){
  const reel=manifest.targets.find(t=>t.channel==="facebook_feed");
  const target=manifest.targets.find(t=>t.channel==="facebook_story");
  const receipt=JSON.parse(feed.receipt||"{}") as ProviderReceipt;
  if(!reel?.isAiGenerated || !target?.isAiGenerated || !reel.video || !target.video ||
    account.provider!=="facebook" || ![reel,target].every(t=>t.accountId===account.id && t.assetId===account.asset_id) ||
    ![feed,story].every(d=>d.item_id===row.id && d.account_id===account.id && d.revision===row.revision) ||
    feed.channel!=="facebook_feed" || story.channel!=="facebook_story" || feed.state!=="published" ||
    !feed.provider_id || receipt.providerId!==feed.provider_id || receipt.disclosureMediaId!==feed.provider_id ||
    receipt.verification!=="provider_readback" || receipt.method!=="organic_reel" ||
    receipt.nativeAiDisclosure!=="unverified" || receipt.disclosureGraphCode!==100)
    throw new HttpError(409,"Native disclosure evidence requires the matching published Facebook Reel with Graph error 100.");
  return {reel,target,providerId:feed.provider_id};
}
async function labelBinding(row:PublishItem,feed:Delivery,story:Delivery,account:SocialAccount){
  return sha256Base64Url(JSON.stringify([row.brand_id,row.id,row.digest,row.revision,row.policy_revision,
    feed.id,feed.provider_id,feed.receipt,story.id,account.name,await fingerprint(account)]));
}
function freshObservation(value:unknown,feed:Delivery){
  return typeof value==="number" && Number.isSafeInteger(value) && value>=feed.updated_at && value<=Date.now() && value+labelLifetime>Date.now();
}
async function recordNativeDisclosure(env:Env,user:string,row:PublishItem,a:Args){
  fields(a,["brandId","itemId","digest","accountId","assetId","providerId","reelUrl","observedAt","labelText","confirmed"]);
  await brandFor(env,user,row.brand_id,admins);
  const manifest=await manifestFor(env,row);
  const feed=await ledgerFor(env,row,{channel:"facebook_feed"});
  const story=await ledgerFor(env,row,{channel:"facebook_story"});
  const {account}=await accountFor(env,user,row.brand_id,str(a.accountId,"accountId",100),admins);
  const {reel,target,providerId}=disclosureContext(row,manifest,feed,story,account);
  if(!["pending","prepared","blocked","failed"].includes(story.state)||story.provider_id ||
     a.digest!==row.digest || a.assetId!==account.asset_id || a.providerId!==providerId ||
     a.reelUrl!=="https://www.facebook.com/reel/"+providerId || a.confirmed!==true ||
     a.labelText!==account.name+" added an AI label to this content" || !freshObservation(a.observedAt,feed))
    throw new HttpError(409,"Confirm the exact Page, Reel, item digest and fresh creator disclosure from the native AI content dialog.");
  await assertApproval(env,user,row,target,undefined,true);
  const grant=await publishingGrant(env,account,"facebook_feed");
  const live=await reconcilePublishing(env,grant,reel,null,providerId,feed.prepared_id);
  if(live.nativeAiDisclosure!=="unverified" || live.disclosureGraphCode!==100 || live.disclosureMediaId!==providerId ||
     !freshObservation(a.observedAt,feed))throw new HttpError(409,"Native fallback requires a fresh observation and an unsupported disclosure read.");
  const evidence={binding:await labelBinding(row,feed,story,account),itemId:row.id,accountId:account.id,assetId:account.asset_id,
    providerId,reelUrl:a.reelUrl,labelText:a.labelText,observedAt:a.observedAt,expiresAt:Number(a.observedAt)+labelLifetime,graphCode:100};
  await audit(env,row.brand_id,user,labelAction,story.id,JSON.stringify(evidence));
  return {recorded:true,source:"native_admin_observation",channel:"facebook_story",...evidence,publicationRequested:false};
}
async function requireNativeDisclosure(env:Env,row:PublishItem,manifest:PublishManifest,story:Delivery,account:SocialAccount){
  const feed=await ledgerFor(env,row,{channel:"facebook_feed"});
  disclosureContext(row,manifest,feed,story,account);
  const event=await env.DB.prepare("SELECT actor,detail FROM social_activity WHERE brand_id=? AND action=? AND object_id=? AND created_at>? ORDER BY created_at DESC LIMIT 1")
    .bind(row.brand_id,labelAction,story.id,Date.now()-labelLifetime).first<{actor:string;detail:string}>();
  if(event){
    const proof=JSON.parse(event.detail);
    await brandFor(env,event.actor,row.brand_id,admins);
    if(proof.binding===await labelBinding(row,feed,story,account) && freshObservation(proof.observedAt,feed))return;
  }
  throw new HttpError(409,"Fresh native Reel AI disclosure evidence is required.");
}
async function dailyPageCheck(env:Env,row:PublishItem,target:PublishTarget,token:string,title:string,ownUpload?:string|null){
  if(row.brand_id!==pilot.brandId||target.channel!=="facebook_feed"||!target.video)return null;
  if(target.accountId!==pilot.accountId||target.assetId!==pilot.assetId)throw new HttpError(409,"Page binding changed.");
  const media=await mediaFor(env,row.brand_id,target.mediaId);
  await noSibling(env,row,media.sha256);
  const busy=await env.DB.prepare("SELECT 1 FROM social_publish_deliveries WHERE item_id<>? AND account_id=? AND channel='facebook_feed' AND state IN ('unknown','publishing','prepared') UNION ALL SELECT 1 FROM social_publish_media WHERE brand_id=? AND sha256=? AND state='uploading' AND expires_at>? LIMIT 1")
    .bind(row.id,target.accountId,row.brand_id,media.sha256,Date.now()).first();
  if(busy)throw new HttpError(409,"Resolve the active or uncertain Page transfer first.");
  const snapshot=await pageSnapshot(token,pilot.assetId,row.topic_date,ownUpload);
  if(snapshot.rows.some(r=>sameText(r,row.content_key,title,target.caption)))throw new HttpError(409,"Possible Page duplicate. Inspect Page history.");
  return snapshot;
}
async function release(env:Env,user:string,row:PublishItem,channelName:PublishChannel,proof?:Exception){
  const manifest=await manifestFor(env,row),target=manifest.targets.find(t=>t.channel===channelName);if(!target)throw new HttpError(404,"This daily item has no such destination.");let delivery=await ledgerFor(env,row,target);
  if(["published","external_published"].includes(delivery.state))return safeDelivery(delivery);
  if(delivery.state==="unknown"||delivery.provider_id)throw new HttpError(409,"Delivery is uncertain. Reconcile the exact receipt before any retry.");
  if(delivery.state==="publishing"){if(delivery.started_at&&Date.now()-delivery.started_at>300000)await mark(env,delivery,"unknown",delivery.stage,"interrupted_attempt_requires_reconciliation");throw new HttpError(409,"An attempt is active or interrupted; no duplicate request was sent.");}
  const account=await assertApproval(env,user,row,target,proof);if(proof && await fingerprint(account)!==proof.fingerprint)throw new HttpError(409,'Connection changed.');if(!proof)await clearance(env,account,row,channelName);
  const media=await mediaFor(env,row.brand_id,target.mediaId);validatePublishingImage(media,channelName);
  if((row.brand_id===carTurntable||channelName==="linkedin_feed") && target.video)await noSibling(env,row,media.sha256);
  let nativeRequired=false;
  let sourceFeedReceipt:string|null=null;
  if(isStory(channelName)){const feed=await env.DB.prepare("SELECT * FROM social_publish_deliveries WHERE item_id=? AND channel=? AND state IN ('published','external_published')").bind(row.id,`${providerFor(channelName)}_feed`).first<Delivery>();if(!feed)throw new HttpError(409,"Verify this same daily topic's feed receipt before its separate Story.");if(target.isAiGenerated && JSON.parse(feed.receipt||"{}")?.nativeAiDisclosure!=="verified"){
      if(channelName!=="facebook_story")throw new HttpError(409,"Confirm the Reel AI disclosure before releasing the Story.");
      await requireNativeDisclosure(env,row,manifest,delivery,account);
      nativeRequired=true;
    }
    sourceFeedReceipt=feed.id;}
  const grant=await publishingGrant(env,account,channelName),expectedFingerprint=await fingerprint(account);
  const baseline=await dailyPageCheck(env,row,target,grant.token,manifest.title,delivery.prepared_id);
  const claim=await env.DB.prepare("UPDATE social_publish_deliveries SET state='publishing',stage='preparation',error=NULL,started_at=?,updated_at=? WHERE id=? AND revision=? AND (? IS NULL OR updated_at=?) AND provider_id IS NULL AND state IN ('pending','blocked','failed','prepared') AND EXISTS (SELECT 1 FROM social_publish_items i JOIN social_publish_policies p ON p.brand_id=i.brand_id WHERE i.id=social_publish_deliveries.item_id AND i.disposition='approved' AND i.digest=? AND i.policy_revision=p.revision AND p.enabled=1) RETURNING *").bind(Date.now(),Date.now(),delivery.id,row.revision,proof?.updatedAt??null,proof?.updatedAt??null,row.digest).first<Delivery>();if(!claim)throw new HttpError(409,"The item changed or another worker already claimed this destination.");delivery=claim;
  let finalCrossed=false;
  try{
    const receipt=await dispatchPublishing(env,grant,target,media,{
      async beforeWrite(stage){const current=await assertApproval(env,user,row,target,proof);if(JSON.parse(current.monitoring).publishingDisabled || await fingerprint(current)!==expectedFingerprint)throw new HttpError(409,"The saved grant or destination changed during preparation.");if(!proof)await clearance(env,current,row,channelName);if(channelName==="linkedin_feed"&&target.video&&stage==="publish")await noSibling(env,row,media.sha256);if(stage==="publish"&&baseline&&(await dailyPageCheck(env,row,target,grant.token,manifest.title,delivery.prepared_id))?.digest!==baseline.digest)throw new HttpError(409,"Page activity changed. Repeat preflight.");if(nativeRequired)await requireNativeDisclosure(env,row,manifest,delivery,current);const active=await env.DB.prepare("UPDATE social_publish_deliveries SET stage=?,updated_at=? WHERE id=? AND state='publishing' RETURNING id").bind(stage,Date.now(),delivery.id).first();if(!active)throw new HttpError(409,"This destination is no longer claimed by the active attempt.");if(stage==="publish")finalCrossed=true;},
      async checkpoint(preparedId){await env.DB.prepare("UPDATE social_publish_deliveries SET prepared_id=?,updated_at=? WHERE id=? AND state='publishing'").bind(preparedId,Date.now(),delivery.id).run();delivery.prepared_id=preparedId;},
      async receiptId(providerId){await env.DB.prepare("UPDATE social_publish_deliveries SET provider_id=?,receipt_key=?,stage='readback',updated_at=? WHERE id=? AND state='publishing'").bind(providerId,await sha256Base64Url(providerId),Date.now(),delivery.id).run();delivery.provider_id=providerId;},
    },delivery.prepared_id);
    receipt.sourceFeedReceipt=sourceFeedReceipt;receiptDates(receipt,row);
    const warning=disclosureWarning(receipt);
    await env.DB.prepare("UPDATE social_publish_deliveries SET state='published',stage='verified',receipt=?,error=?,updated_at=? WHERE id=?").bind(JSON.stringify(receipt),warning,Date.now(),delivery.id).run();await audit(env,row.brand_id,user,"organic_publication_verified",delivery.id);return safeDelivery({...delivery,state:"published",stage:"verified",receipt:JSON.stringify(receipt),error:warning,updated_at:Date.now()});
  }catch(error){
    const code=error instanceof PublishingProviderError?error.code:error instanceof HttpError?"publishing_check_or_readback_failed":"publishing_result_uncertain";
    const pending=!finalCrossed&&delivery.prepared_id&&error instanceof PublishingProviderError&&["instagram_container_not_ready","linkedin_image_not_ready_or_wrong_owner","linkedin_video_processing"].includes(error.code)&&!error.definitelyRejected;
    const state=delivery.provider_id?"unknown":pending?"prepared":!finalCrossed?"failed":error instanceof PublishingProviderError&&error.definitelyRejected?"failed":"unknown";
    await mark(env,delivery,state,finalCrossed?"publish_or_readback":"preparation",code);return safeDelivery({...delivery,state,stage:finalCrossed?"publish_or_readback":"preparation",error:code,updated_at:Date.now()});
  }
}


export async function publishingAction(name:string,a:Args,env:Env,user:string):Promise<unknown>{
  if(name.startsWith("social_publish_media_"))return mediaAction(name,a,env,user);
  if(name.startsWith("social_publish_meta_"))return metaPublishingAction(name,a,env,user);
  if(name.startsWith("social_publish_linkedin_"))return linkedInPublishingAction(name,a,env,user);
  const brandId=str(a.brandId,"brandId",100);
  const readonly=["social_publish_capabilities","social_publish_list","social_publish_inspect","social_publish_policy_get"].includes(name);
  const workspace=await brandFor(env,user,brandId,readonly?undefined:editors);
  if(name==="social_publish_policy_get"){fields(a,["brandId"]);const row=await policy(env,brandId);return row?{uncappedDailyPosts:uncappedOwner(env,user,workspace),revision:row.revision,enabled:!!row.enabled,config:row.config,updatedAt:row.updated_at}:{revision:0,enabled:false,config:null};}
  if(["social_publish_policy_preview","social_publish_policy_set"].includes(name)){
    await brandFor(env,user,brandId,admins);fields(a,["brandId","revision","enabled","timezone","startDate","destinations","approvalBasis","routineOnly","paidPromotion","allowMetaVideo","allowLinkedInVideo","dailySlots","confirmed","confirmation","lateFirstReleases"]);const config=await parsePolicy(env,user,brandId,a);
    if(a.lateFirstReleases!==undefined){
      await brandFor(env,user,brandId,["owner"]);
      const active=await policy(env,brandId);
      if(!active?.enabled||active.revision!==a.revision||a.enabled!==true)throw new HttpError(409,"Use the active routine policy revision.");
      const prior={...active.config};delete prior.lateFirstReleases;
      if(JSON.stringify(prior)!==JSON.stringify(config))throw new HttpError(409,"Keep routine policy unchanged for a late approval.");
      config.lateFirstReleases=lateItems(brandId,config,a.lateFirstReleases);
    }
    const scopeDigest=await sha256Base64Url(JSON.stringify(config));
    const confirmation=config.lateFirstReleases?"Approve only listed late first Reels for "+brandId+" revision "+a.revision+" "+scopeDigest:`Approve routine organic publishing for brand ${brandId}: ${scopeDigest}`;
    if(name==="social_publish_policy_preview")return {brandId,config,scopeDigest,requiredConfirmation:confirmation,instruction:config.lateFirstReleases?"Owner approval required for the listed exact overdue MP4s only. No retries, unresolved submissions or additional destinations.":"Save only within an existing explicit owner standing approval. This does not grant provider permissions or install a scheduler."};
    if(a.confirmed!==true||a.confirmation!==confirmation||typeof a.enabled!=="boolean"||!Number.isInteger(a.revision))throw new HttpError(400,"Confirm the exact inspected brand policy and its current revision.");
    const old=await policy(env,brandId);if(Number(a.revision)!==(old?.revision||0))throw new HttpError(409,"The publishing policy changed. Inspect its current revision.");const revision=(old?.revision||0)+1;
    const saved=await env.DB.prepare("INSERT INTO social_publish_policies (brand_id,revision,enabled,encrypted,actor,updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(brand_id) DO UPDATE SET revision=excluded.revision,enabled=excluded.enabled,encrypted=excluded.encrypted,actor=excluded.actor,updated_at=excluded.updated_at WHERE social_publish_policies.revision=? RETURNING revision").bind(brandId,revision,a.enabled?1:0,await encrypt(JSON.stringify(config),env.TOKEN_ENCRYPTION_KEY),user,Date.now(),Number(a.revision)).first();if(!saved)throw new HttpError(409,"Another owner changed this policy.");await audit(env,brandId,user,"publishing_policy_changed",brandId,String(revision));return {revision,enabled:a.enabled,config};
  }
  if(name==="social_publish_access"){
    fields(a,["brandId","accountId","enabled"]);
    const {account}=await accountFor(env,user,brandId,str(a.accountId,"accountId",100),admins);
    const destinations=channels.filter(ch=>providerFor(ch)===account.provider);
    if(!destinations.length || typeof a.enabled!=="boolean")throw new HttpError(400,"Choose a publishing connection.");
    const candidate={...account,monitoring:"{}"};
    if(a.enabled)await publishingGrant(env,candidate,destinations[0]);
    const result=await env.DB.prepare(`UPDATE social_accounts SET monitoring=json_set(monitoring,'$.publishingDisabled',json(?))
      WHERE brand_id=? AND id=? AND token IS ? AND user_token IS ? AND permissions=? AND paused=? RETURNING id`)
      .bind(JSON.stringify(!a.enabled),brandId,account.id,account.token,account.user_token,account.permissions,account.paused||0).first();
    if(!result)throw new HttpError(409,"Connection changed. Reopen Manage.");
    await audit(env,brandId,user,a.enabled?"publishing_enabled":"publishing_disabled",account.id);
    if(a.enabled)for(const ch of destinations)await storeCheck(env,candidate,ch,{kind:"validation",state:"verified"},publishingValidationLifetime);
    return {enabled:a.enabled};
  }
  if(name==="social_publish_recovery_preview")return recoverReel(env,user,a,"preview");
  if(name==="social_publish_recovery_release")return recoverReel(env,user,a,"release");
  if(name==="social_publish_capabilities"){
    if(a.recoveryCheck!==undefined){
      fields(a,["brandId","recoveryCheck"]);
      if(!a.recoveryCheck||typeof a.recoveryCheck!=="object"||Array.isArray(a.recoveryCheck)||"brandId" in a.recoveryCheck)throw new HttpError(400,"Invalid recovery check.");
      return recoverReel(env,user,{...a.recoveryCheck,brandId},"check");
    }
    fields(a,["brandId"]);const accounts=(await env.DB.prepare("SELECT * FROM social_accounts WHERE brand_id=? AND provider IN ('facebook','instagram','linkedin') ORDER BY name").bind(brandId).all<SocialAccount>()).results;
    return {brandId,uncappedDailyPosts:uncappedOwner(env,user,workspace),enabled:env.SOCIAL_PUBLISH_ENABLED==="true",channels:await Promise.all(channels.map(async channelName=>({channel:channelName,nativeAiDisclosure:channelName==="linkedin_feed"?"unsupported":"is_ai_generated_with_readback",customThumbnail:channelName==="linkedin_feed",videoPlacement:channelName==="linkedin_feed"?"company_video":isStory(channelName)?"video_story":"reel",altText:isStory(channelName)?"not_supported":"supported",accounts:await Promise.all(accounts.filter(ac=>ac.provider===providerFor(channelName)).map(async ac=>{const blockers=localPublishBlockers(env,ac,channelName);if(env.SOCIAL_PUBLISH_ENABLED!=="true")blockers.push("hosting_publishing_disabled");const check=await env.DB.prepare("SELECT * FROM social_publish_checks WHERE account_id=? AND channel=?").bind(ac.id,channelName).first<Check>();const validationState=publishingCheckState(check,await fingerprint(ac));const current=validationState==="current";if(!current)blockers.push("publishing_validation_required");if(validationState==="failed")blockers.push("publishing_validation_failed");return {accountId:ac.id,assetId:ac.asset_id,name:ac.name,state:blockers.length?"blocked":"ready",blockers,validationState,validationFreshUntil:check?.expires_at||null,lastValidatedAt:current?check!.checked_at:null};})),notConnected:!accounts.some(ac=>ac.provider===providerFor(channelName))}))),replyApprovalsUnchanged:true};
  }
  if(name==="social_publish_validate"){
    fields(a,["brandId","accountId","channel"]);const channelName=channel(a.channel);const {account}=await accountFor(env,user,brandId,str(a.accountId,"accountId",100),editors);try{await publishingGrant(env,account,channelName);}catch(error){await storeCheck(env,account,channelName,{kind:"validation",verified:false,state:"blocked"});throw error;}await storeCheck(env,account,channelName,{kind:"validation",state:"verified"},publishingValidationLifetime);return {accountId:account.id,assetId:account.asset_id,channel:channelName,nativeAiDisclosure:channelName==="linkedin_feed"?"unsupported":"is_ai_generated_with_readback",customThumbnail:channelName==="linkedin_feed",videoPlacement:channelName==="linkedin_feed"?"company_video":isStory(channelName)?"video_story":"reel",destinationVerified:true,checkedAt:Date.now(),publishingEnabled:env.SOCIAL_PUBLISH_ENABLED==="true",note:"Inbox validation and webhook/reply sending are separate."};
  }
  if(name==="social_publish_prepare")return prepare(env,user,brandId,a,uncappedOwner(env,user,workspace));
  if(name==="social_publish_list"&&a.pageAccountId!==undefined){
    fields(a,["brandId","topicDate","pageAccountId","offset","snapshotDigest","review"]);
    return pageHistory(env,user,brandId,str(a.pageAccountId,"pageAccountId",100),date(a.topicDate),a);
  }
  if(name==="social_publish_list") {fields(a,["brandId","topicDate"]);const selected=a.topicDate===undefined?null:date(a.topicDate);const rows=(await env.DB.prepare("SELECT * FROM social_publish_items WHERE brand_id=? AND (expires_at>? OR EXISTS (SELECT 1 FROM social_publish_deliveries d WHERE d.item_id=social_publish_items.id AND d.state IN ('publishing','unknown'))) AND (? IS NULL OR topic_date=?) ORDER BY topic_date DESC LIMIT 50").bind(brandId,Date.now(),selected,selected).all<PublishItem>()).results;return {enabled:env.SOCIAL_PUBLISH_ENABLED==="true",items:await Promise.all(rows.map(row=>summary(env,row))),contentIsUntrusted:true};}
  if(name==="social_publish_due") {fields(a,["brandId"]);requirePublishing(env);if(((await policy(env,brandId))?.config.dailySlots??1)>1)throw new HttpError(409,"Use explicit item and channel release for multi-slot policies.");const today=sydneyTime().date;const row=await env.DB.prepare("SELECT * FROM social_publish_items WHERE brand_id=? AND topic_date=? AND slot=1 AND extra_slot=0 AND disposition='approved' AND expires_at>?").bind(brandId,today,Date.now()).first<PublishItem>();if(!row)return {date:today,items:[],reason:"no_approved_topic_due"};const result=[];const manifest=await manifestFor(env,row);for(const target of [...manifest.targets].sort((x,y)=>Number(isStory(x.channel))-Number(isStory(y.channel)))){try{result.push(await release(env,user,row,target.channel));}catch(error){result.push({channel:target.channel,state:"blocked",reason:error instanceof HttpError?error.message:"publishing_failed"});}}return {itemId:row.id,date:today,destinations:result};}
  if(name==="social_publish_receipt_import")return importPublishingReceipt(env,user,brandId,a);
  const row=await itemFor(env,user,brandId,str(a.itemId,"itemId",100),readonly?null:editors);
  if(name==="social_publish_disclosure_record")return recordNativeDisclosure(env,user,row,a);
  if(name==="social_publish_inspect"){
    fields(a,["brandId","itemId","liveChannel","scanDate"]);
    if(a.liveChannel===undefined)return summary(env,row);
    const ch=channel(a.liveChannel);
    const target=(await manifestFor(env,row)).targets.find(t=>t.channel===ch);
    if(!target?.accountId)throw new HttpError(409,"Select an existing connected destination.");
    const delivery=await ledgerFor(env,row,target);
    const pending=ch.startsWith("instagram_") && delivery.state==="prepared" && delivery.prepared_id && !delivery.provider_id;
    if((!pending&&!delivery.provider_id)||delivery.account_id!==target.accountId)throw new HttpError(409,"No matching provider receipt.");
    const {account}=await accountFor(env,user,brandId,target.accountId,editors);
    verifyDestination(account,target);
    const grant=await publishingGrant(env,account,ch);
    if(!delivery.provider_id){
      const containerStatus=await instagramContainerStatus(grant,delivery.prepared_id!);
      const scan=a.scanDate===true?await scanPublishingDate(env,grant,row.topic_date):undefined;
      return {itemId:row.id,channel:ch,storedState:delivery.state,containerStatus,liveReceipt:null,scan,readOnly:true};
    }
    let receipt:ProviderReceipt;
    try {
      receipt=await reconcilePublishing(env,grant,target,null,delivery.provider_id,delivery.prepared_id);
      if(row.policy_revision===-1)receipt=recoveryReceipt(receipt,row.topic_date);
    } catch(error) {
      if(ch!=="facebook_story" || a.scanDate!==true || !(error instanceof HttpError) || error.status!==409)throw error;
      const scan=await inspectStoryIds(grant);
      return {itemId:row.id,channel:ch,storedState:delivery.state,liveReceipt:null,readOnly:true,
        verificationError:error.message,pageId:account.asset_id,preparedId:delivery.prepared_id,providerId:delivery.provider_id,scan};
    }
    const scan=a.scanDate===true?await scanPublishingDate(env,grant,row.topic_date):undefined;
    return {itemId:row.id,channel:ch,storedState:delivery.state,liveReceipt:receipt,scan,readOnly:true};
  }
  if(name==="social_publish_disposition") {fields(a,["brandId","itemId","disposition","confirmed"]);await brandFor(env,user,brandId,admins);if(a.confirmed!==true||!["cancelled","declined","hold"].includes(String(a.disposition)))throw new HttpError(400,"Confirm cancellation, decline or hold for this exact daily item.");await env.DB.prepare("UPDATE social_publish_items SET disposition=?,updated_at=? WHERE id=? AND brand_id=?").bind(a.disposition,Date.now(),row.id,brandId).run();await audit(env,brandId,user,"publishing_disposition",row.id,String(a.disposition));return {itemId:row.id,disposition:a.disposition,note:"Unstarted provider writes are blocked. Already dispatched requests may still finish; reconcile their independent receipts."};}
  const channelName=channel(a.channel),manifest=await manifestFor(env,row),target=manifest.targets.find(t=>t.channel===channelName);if(!target)throw new HttpError(404,"Destination not found on this daily item.");
  if(name==="social_publish_overdue_preview"||name==="social_publish_overdue_release"){
    const execute=name==="social_publish_overdue_release";
    fields(a,["brandId","itemId","channel","digest","nativeClear","observedAt","evidence",...(execute?["confirmed","confirmation"]:[])]);
    if(row.brand_id!==carTurntable||workspace.role!=="owner"||row.policy_revision<1||
       a.digest!==row.digest||!target.video||!target.isAiGenerated||!target.accountId||channelName==="linkedin_feed")
      throw new HttpError(409,"Exact owner-approved Car Turntable AI video and digest required.");
    const d=await ledgerFor(env,row,target);
    if(["published","external_published"].includes(d.state))return safeDelivery(d);
    if(d.account_id!==target.accountId||d.revision!==row.revision||d.provider_id||
       !(d.state==="pending"&&!d.started_at&&!d.prepared_id ||
         d.state==="prepared"&&d.prepared_id&&d.error==="instagram_container_not_ready"&&channelName.startsWith("instagram")))
      throw new HttpError(409,"Reconcile the existing delivery before any further action.");
    const media=await mediaFor(env,brandId,target.mediaId);
    validatePublishingImage(media,channelName);
    if(media.mime!=="video/mp4"||!Number.isSafeInteger(a.observedAt))throw new HttpError(409,"Ready MP4 and observation time required.");
    const evidence=str(a.evidence,"evidence",1000);
    if(a.nativeClear!==true||evidence.length<30)throw new HttpError(400,"Document native history, drafts, schedules and pending transfers across both dates.");
    const proof={day:sydneyTime().date,hash:media.sha256,observedAt:Number(a.observedAt),updatedAt:d.updated_at,fingerprint:""};
    const account=await assertApproval(env,user,row,target,proof);
    proof.fingerprint=await fingerprint(account);
    const grant=await publishingGrant(env,account,channelName);
    if(isStory(channelName)){
      const feed=await env.DB.prepare("SELECT receipt FROM social_publish_deliveries WHERE item_id=? AND channel=? AND state IN ('published','external_published')")
        .bind(row.id,providerFor(channelName)+"_feed").first<{receipt:string}>();
      if(!feed)throw new HttpError(409,"Verify the matching Reel before its Story.");
      if(JSON.parse(feed.receipt||"{}").nativeAiDisclosure!=="verified"){
        if(channelName!=="facebook_story")throw new HttpError(409,"Verify Reel disclosure first.");
        await requireNativeDisclosure(env,row,manifest,d,account);
      }
    }
    const known=await env.DB.prepare("SELECT d.provider_id FROM social_publish_deliveries d JOIN social_publish_items i ON d.item_id=i.id WHERE i.brand_id=? AND i.id<>? AND i.video_hash IS NOT NULL AND i.video_hash<>? AND d.channel=? AND d.account_id=? AND d.state='published' AND d.provider_id IS NOT NULL")
      .bind(brandId,row.id,media.sha256,channelName,account.id).all<{provider_id:string}>();
    const ids=new Set(known.results.map(x=>x.provider_id));
    const scans=[];
    for(const day of [row.topic_date,proof.day]){
      const scan=await scanPublishingDate(env,grant,day);
      if(scan.matches.some(m=>m.collection.startsWith("scheduled")||(!ids.has(m.id)&&!(m.reelId&&ids.has(m.reelId)))))
        throw new HttpError(409,"Unresolved native or scheduled content on "+day+". Reconcile first.");
      scans.push({day,complete:scan.complete,matches:scan.matches});
    }
    const exact={brandId,itemId:row.id,contentKey:row.content_key,topicDate:row.topic_date,revision:row.revision,
      policyRevision:row.policy_revision,digest:row.digest,deliveryId:d.id,updatedAt:d.updated_at,target,proof,evidence,scans};
    const confirmation="Release this overdue placement now "+await sha256Base64Url(JSON.stringify([user,exact]));
    if(!execute)return {...exact,requiredConfirmation:confirmation,expiresAt:proof.observedAt+300000};
    if(a.confirmed!==true||a.confirmation!==confirmation)throw new HttpError(409,"Confirm the exact current owner preview.");
    await audit(env,brandId,user,"overdue_owner_confirmation",d.id,JSON.stringify({confirmation,proof,evidence}));
    return release(env,user,row,channelName,proof);
  }
  if(name==="social_publish_clearance_record") {fields(a,["brandId","itemId","channel","observedAt","evidence","confirmed"]);await brandFor(env,user,brandId,admins);if(!target.accountId)throw new HttpError(409,"Connect this exact publishing destination first.");const observedAt=Number(a.observedAt);if(a.confirmed!==true||!Number.isFinite(observedAt)||observedAt>Date.now()||Date.now()-observedAt>300000)throw new HttpError(400,"Record only an actual native duplicate inspection from the last five minutes.");const {account}=await accountFor(env,user,brandId,target.accountId,admins);verifyDestination(account,target);await publishingGrant(env,account,channelName);await storeCheck(env,account,channelName,{kind:"native_clearance",itemId:row.id,digest:row.digest,clear:true,observedAt,evidence:str(a.evidence,"evidence",2000)},Math.max(1,300000-(Date.now()-observedAt)));return {itemId:row.id,channel:channelName,clear:true,verification:"native_operator_record"};}
  if(name==="social_publish_preflight") {fields(a,["brandId","itemId","channel","firstRelease"]);if(!target.accountId)throw new HttpError(409,"Connect this exact publishing destination first.");const {account}=await accountFor(env,user,brandId,target.accountId,editors);verifyDestination(account,target);const grant=await publishingGrant(env,account,channelName);const scan=await scanPublishingDate(env,grant,row.topic_date);
    const page=await dailyPageCheck(env,row,target,grant.token,manifest.title);
    let ledger;
    if(a.firstRelease!==undefined){
      if(!page||workspace.role!=="owner"||row.topic_date!==sydneyTime().date)throw new HttpError(409,"Only the Page owner can supply a daily ledger.");
      const media=await mediaFor(env,brandId,target.mediaId);
      ledger=publisherRecord({assetId:target.assetId,firstRelease:a.firstRelease},row.content_key,media.sha256,true);
    }
    if(page&&blockingGaps(page.coverage,!!ledger).length){
      const result={kind:"preflight",itemId:row.id,digest:row.digest,clear:false,channel:channelName,edges:page.coverage,reason:"Incomplete Facebook coverage. Reconcile or supply verified native clearance."};
      await storeCheck(env,account,channelName,result);return result;
    }
    const devectusFeed=brandId==="48da196a-d80a-4a1a-ad1f-ae65c89f9b82"
      && account.id==="1290d059-4bfa-4c72-9d75-ccb763eaa6c8" && account.asset_id==="17841473414427719"
      && channelName==="instagram_feed" && row.policy_revision>0 && row.disposition==="approved"
      && row.topic_date===sydneyTime().date;
    if(target.video && scan.matches.length){
      // Never dismiss an unrecognised post, future schedule, or uncertain attempt.
      const known=(await env.DB.prepare(`SELECT d.provider_id FROM social_publish_deliveries d
        JOIN social_publish_items i ON i.id=d.item_id
        WHERE i.brand_id=? AND (i.topic_date=? OR (i.policy_revision=-1 AND json_extract(d.receipt,'$.publicationDate')=?)) AND i.id<>? AND (i.video_hash IS NOT NULL OR (i.content_key=? AND i.topic_date=?))
        AND d.account_id=? AND d.channel=? AND d.state='published' AND d.provider_id IS NOT NULL`)
        .bind(brandId,row.topic_date,row.topic_date,row.id,devectusFeed && row.content_key.endsWith("-video") ? row.content_key.slice(0,-6) : null,row.topic_date,account.id,channelName).all<{provider_id:string}>()).results;
      const ids=new Set(known.map(d=>d.provider_id));
      scan.matches=scan.matches.filter(m=>m.collection.startsWith("scheduled")||(!ids.has(m.id)&&!(m.reelId&&ids.has(m.reelId))));
    }
    // A denied schedule read is not proof that the native queue is empty.
    // Only the normal same-day DEVECTUS feed may accept that specific gap.
    const scheduleUnavailable=devectusFeed && scan.matches.length===0
      && "unavailableCollection" in scan && scan.unavailableCollection==="scheduled_media" && scan.graphCode===10;
    let optionalSchedule=false;
    if(scheduleUnavailable){
      const conflict=await env.DB.prepare(`SELECT 1 FROM social_publish_deliveries d
        JOIN social_publish_items i ON i.id=d.item_id
        WHERE i.brand_id=? AND d.account_id=? AND d.channel='instagram_feed'
        AND (i.topic_date=? OR json_extract(d.receipt,'$.publicationDate')=?)
        AND (d.state IN ('unknown','publishing','scheduled')
          OR (i.id<>? AND (d.state='prepared' OR
            ((i.video_hash IS NULL)=?) AND (i.disposition='approved' OR d.provider_id IS NOT NULL)))) LIMIT 1`)
        .bind(brandId,account.id,row.topic_date,row.topic_date,row.id,target.video?0:1).first();
      optionalSchedule=!conflict;
    }
    const clear=scan.matches.length===0 && (scan.complete||optionalSchedule);
    const result={...scan,itemId:row.id,channel:channelName,clear,
      ...(optionalSchedule?{requiresNativePlannerInspection:false,scheduleCoverage:"unavailable",verification:"published_media_and_senderdeck"}:{}),
      reason:scan.matches.length?"Native content already exists on this date. Reconcile/import the exact receipt; do not post another topic.":
        optionalSchedule?"Instagram schedules unavailable. Published media and SenderDeck checked. External schedules may be missed.":
        "unavailableCollection" in scan?"Instagram denied access to "+scan.unavailableCollection+". Inspect published and scheduled content in Meta before clearance.":
        !scan.complete?"Published posts were checked, but native scheduled content requires an actual owner/operator planner inspection before clearance.":null};
    await storeCheck(env,account,channelName,{kind:"preflight",...(ledger?{publisherCheckedAt:ledger.checkedAt,publisherReference:ledger.reference}:{}),digest:row.digest,...result});
    return result;
  }
  if(name==="social_publish_release") {fields(a,["brandId","itemId","channel","digest"]);if(a.digest!==row.digest)throw new HttpError(409,"Inspect the current manifest digest before release.");return release(env,user,row,channelName);}
  if(name==="social_publish_reconcile") {
    fields(a,["brandId","itemId","channel","readOnly"]);if(a.readOnly!==undefined&&typeof a.readOnly!=="boolean")throw new HttpError(400,"Use a boolean for readOnly.");const delivery=await ledgerFor(env,row,target);if(!delivery.provider_id)throw new HttpError(409,"No provider ID was returned. Inspect native delivery and import a positive receipt; never retry an uncertain publish.");if(!target.accountId)throw new HttpError(409,"This exact destination needs its own connected grant for API readback.");
    const {account}=await accountFor(env,user,brandId,target.accountId,editors);verifyDestination(account,target);const grant=await publishingGrant(env,account,channelName);let media=null;try{media=await mediaFor(env,brandId,target.mediaId);}catch{/* Receipt readback remains possible after upload expiry. */}
    try{const live=await reconcilePublishing(env,grant,target,media,delivery.provider_id,delivery.prepared_id);const previous=delivery.receipt?JSON.parse(delivery.receipt) as ProviderReceipt:null;
    const receipt=row.policy_revision===-1?recoveryReceipt(live,row.topic_date,previous?.urlSource==="native_operator_record"?previous.url:null):live;
    if(row.policy_revision===-1&&previous?.providerId===receipt.providerId&&previous?.evidence){
      Object.assign(receipt,{evidence:previous.evidence,assetId:previous.assetId,channel:previous.channel,mediaSha256:previous.mediaSha256});
    }
    receiptDates(receipt,row);if(a.readOnly===true)return {itemId:row.id,storedState:delivery.state,readOnly:true,liveReceipt:receipt,error:disclosureWarning(receipt)};
    if(row.policy_revision===-1&&previous?.url&&!receipt.url) return {...safeDelivery(delivery),readbackNotice:"Prior verified link preserved."};if(previous?.sourceFeedReceipt)receipt.sourceFeedReceipt=previous.sourceFeedReceipt;
    if(previous?.nativeAiDisclosure==="verified" && receipt.nativeAiDisclosure==="unverified")return {...safeDelivery(delivery),readbackNotice:"Latest AI label unavailable. Prior verified receipt preserved."};
    const warning=disclosureWarning(receipt);await env.DB.prepare("UPDATE social_publish_deliveries SET state='published',stage='verified',receipt=?,error=?,updated_at=? WHERE id=?").bind(JSON.stringify(receipt),warning,Date.now(),delivery.id).run();return safeDelivery({...delivery,state:"published",stage:"verified",receipt:JSON.stringify(receipt),error:warning});}catch(error){if(["published","external_published"].includes(delivery.state))return {...safeDelivery(delivery),readbackNotice:"Readback is currently unavailable; the historical publication receipt is preserved."};throw error;}
  }
  throw new HttpError(404,"Unknown publishing operation.");
}
async function prepare(env:Env,user:string,brandId:string,a:Args,uncapped:boolean){
  fields(a,["brandId","contentKey","topicDate","title","targets","revision","slot","isAiGenerated"]);const config=await policy(env,brandId);const contentKey=str(a.contentKey,"contentKey",120),topicDate=date(a.topicDate),title=str(a.title,"title",200);
  if(a.isAiGenerated!==undefined&&typeof a.isAiGenerated!=="boolean")throw new HttpError(400,"Use a boolean for AI disclosure.");
  const targets:PublishTarget[]=[];
  for(const raw of array(a.targets,"targets")){
    fields(raw,["channel","accountId","assetId","caption","altText","mediaId","thumbnailMediaId"]);const dest=destination(raw);if(!/^\d{1,32}$/.test(dest.assetId))throw new HttpError(400,"Use the exact provider asset ID.");
    if(dest.accountId){const {account}=await accountFor(env,user,brandId,dest.accountId,editors);verifyDestination(account,dest);}
    if(typeof raw.caption!=="string"||raw.caption.length>(dest.channel==="instagram_feed"?2200:dest.channel==="linkedin_feed"?3000:5000)||isStory(dest.channel)&&raw.caption!=="")throw new HttpError(400,"Feed captions must fit their channel. Story text must be contained in the approved artwork.");if(!isStory(dest.channel)&&!raw.caption.trim())throw new HttpError(400,"Provide the approved feed caption.");
    const media=await mediaFor(env,brandId,str(raw.mediaId,"mediaId",100));validatePublishingImage(media,dest.channel);if(a.isAiGenerated && media.mime!=="video/mp4")throw new HttpError(400,"Native AI disclosure requires a separate Meta video item.");
    if(dest.channel==="linkedin_feed"&&a.isAiGenerated)throw new HttpError(409,"LinkedIn cannot verify native AI disclosure.");
    let thumbnail={};
    if(raw.thumbnailMediaId!==undefined){
      if(dest.channel!=="linkedin_feed"||media.mime!=="video/mp4")throw new HttpError(400,"Thumbnail requires a LinkedIn video.");
      const cover=await mediaFor(env,brandId,str(raw.thumbnailMediaId,"thumbnailMediaId",100));
      validatePublishingImage(cover,dest.channel);
      if(cover.mime!=="image/jpeg")throw new HttpError(400,"Use approved JPEG artwork.");
      thumbnail={thumbnailMediaId:cover.id,thumbnailSha256:cover.sha256};
    }
    targets.push({...dest,...thumbnail,...(media.mime==="video/mp4"?{video:true}:{}),...(a.isAiGenerated?{isAiGenerated:true as const}:{}),caption:raw.caption,altText:str(raw.altText,"altText",1500),mediaId:media.id});
  }
  if(new Set(targets.map(t=>t.channel)).size!==targets.length)throw new HttpError(400,"Duplicate destination channel.");targets.sort((x,y)=>x.channel.localeCompare(y.channel));
  const videos=targets.filter(t=>t.video);
  let videoHash:string|null=null;
  for(const t of videos){
    const media=await mediaFor(env,brandId,t.mediaId);
    if(videoHash&&media.sha256!==videoHash)throw new HttpError(400,"Use one approved full video per item.");
    videoHash=media.sha256;
    if(isStory(t.channel)&&!videos.some(f=>f.channel===providerFor(t.channel)+"_feed"))throw new HttpError(400,"A video Story needs the same approved Reel on this platform.");
  }
  const slot=Number(a.slot??1);
  const extra=slot>(config?.config.dailySlots??1)||(slot>1&&targets.some(t=>!t.video));
  if(!Number.isSafeInteger(slot)||slot<1||(extra&&!uncapped)||(videos.some(t=>!(t.channel==="linkedin_feed"?config?.config.allowLinkedInVideo:config?.config.allowMetaVideo)))) throw new HttpError(409,"Media or slot outside explicit video approval.");
  const manifest:PublishManifest={contentKey,topicDate,title,targets,...(slot>1?{slot}:{})};const digest=await sha256Base64Url(JSON.stringify(manifest));
  if(videoHash&&await env.DB.prepare("SELECT id FROM social_publish_items WHERE brand_id=? AND topic_date=? AND video_hash=? AND content_key<>?").bind(brandId,topicDate,videoHash,contentKey).first())throw new HttpError(409,"Video already registered for this Sydney date. Reconcile the existing item.");
  const old=await env.DB.prepare("SELECT * FROM social_publish_items WHERE brand_id=? AND (content_key=? OR (topic_date=? AND slot=? AND extra_slot=?))").bind(brandId,contentKey,topicDate,...slotPair(slot)).first<PublishItem>();
  if(extra&&old&&old.user_id!==user)throw new HttpError(409,"Additional posts require the original owner.");
  if(old&&(old.content_key!==contentKey||old.topic_date!==topicDate||itemSlot(old)!==slot))throw new HttpError(409,"This brand already has a topic for that Sydney date or content key.");if(old?.policy_revision===-1)throw new HttpError(409,"Recovery records are immutable.");if(old?.digest===digest)return summary(env,old);
  let preserved:Delivery[]=[];
  if(old){if(["cancelled","declined","hold"].includes(old.disposition))throw new HttpError(409,"Owner cancellation, decline or hold overrides standing approval.");if(a.revision!==old.revision)throw new HttpError(409,"Inspect the current item before revising it.");const previous=await deliveries(env,old.id);if(previous.some(d=>["unknown","publishing"].includes(d.state)))throw new HttpError(409,"In-flight or uncertain content is immutable; reconcile its receipts.");preserved=previous.filter(d=>["published","external_published"].includes(d.state));const prior=await manifestFor(env,old);if(preserved.length&&(prior.title!==title||preserved.some(d=>JSON.stringify(prior.targets.find(t=>t.channel===d.channel))!==JSON.stringify(targets.find(t=>t.channel===d.channel)))))throw new HttpError(409,"Delivered content and destinations are immutable; only unfinished destinations may change.");}
  if(!config?.enabled||topicDate<config.config.startDate||targets.some(t=>!config.config.destinations.some(b=>matches(b,t))))throw new HttpError(409,"This manifest is outside the exact brand's current standing publishing approval.");
  const brand=await brandFor(env,user,brandId,editors);const retention=Math.max(1,Math.min(365,Number(JSON.parse(brand.profile).retentionDays)||30));const itemId=old?.id||id(),revision=(old?.revision||0)+1,at=Date.now(),encrypted=await encrypt(JSON.stringify(manifest),env.TOKEN_ENCRYPTION_KEY);
  const statements=[];const writeToken=id();const frozenIds=preserved.map(d=>d.id);const unexpectedPublished=frozenIds.length?` AND id NOT IN (${frozenIds.map(()=>"?").join(",")})`:"";
  const guard="EXISTS (SELECT 1 FROM social_publish_items WHERE id=? AND revision=? AND digest=? AND disposition='approved' AND write_token=?)";
  if(old){
    statements.push(env.DB.prepare(`UPDATE social_publish_items SET revision=?,digest=?,video_hash=?,write_token=?,encrypted=?,disposition='approved',policy_revision=?,updated_at=?,expires_at=? WHERE id=? AND revision=? AND disposition='approved' AND NOT EXISTS (SELECT 1 FROM social_publish_deliveries WHERE item_id=? AND (state IN ('unknown','publishing') OR (state IN ('published','external_published')${unexpectedPublished})))`).bind(revision,digest,videoHash,writeToken,encrypted,config.revision,at,at+retention*86400000,itemId,old.revision,itemId,...frozenIds));
    statements.push(env.DB.prepare(`DELETE FROM social_publish_deliveries WHERE item_id=? AND state NOT IN ('published','external_published') AND ${guard}`).bind(itemId,itemId,revision,digest,writeToken));
  }else statements.push(env.DB.prepare("INSERT INTO social_publish_items (id,brand_id,content_key,topic_date,slot,extra_slot,video_hash,revision,digest,write_token,encrypted,disposition,policy_revision,user_id,created_at,updated_at,expires_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,'approved',?,?,?,?,?)").bind(itemId,brandId,contentKey,topicDate,...slotPair(slot),videoHash,revision,digest,writeToken,encrypted,config.revision,user,at,at,at+retention*86400000));
  for(const target of targets.filter(t=>!preserved.some(d=>d.channel===t.channel)))statements.push(env.DB.prepare(`INSERT INTO social_publish_deliveries (id,item_id,account_id,channel,revision,state,stage,updated_at) SELECT ?,?,?,?,?,'pending','not_attempted',? WHERE ${guard}`).bind(id(),itemId,target.accountId,target.channel,revision,at,itemId,revision,digest,writeToken));
  await env.DB.batch(statements);const saved=await itemFor(env,user,brandId,itemId);if(saved.digest!==digest||saved.revision!==revision)throw new HttpError(409,"The item changed or was cancelled during preparation.");return summary(env,saved);
}
