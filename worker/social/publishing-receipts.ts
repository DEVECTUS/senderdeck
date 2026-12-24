import { uncappedOwner, itemSlot, slotPair } from "./publishing-limits";
import { HttpError } from "../auth";
import type { Env } from "../env";
import { recoveryReceipt } from "./publishing-recovery";
import { publishingGrant, reconcilePublishing } from "./publishing-providers";
import { decrypt, encrypt, sha256Base64Url } from "../crypto";
import { accountFor, admins, audit, brandFor, id, str } from "./model";
import { date, destination, fields, isStory, safeUrl, sydneyTime, verifyDestination, type Delivery, type ProviderReceipt, type PublishItem, type PublishManifest } from "./publishing-model";

// An authenticated native observation is recorded as such, never relabelled API proof.
// Published history survives Story expiry and contradictory legacy expiry labels.
export async function importPublishingReceipt(env:Env,user:string,brandId:string,a:Record<string,unknown>){
  fields(a,["brandId","contentKey","topicDate","slot","title","channel","accountId","assetId","providerId","url","publishedAt","expiresAt","expiryState","mediaSha256","evidence","confirmed"]);
  const brand=await brandFor(env,user,brandId,admins);const target=destination(a);
  if(!/^\d{1,32}$/.test(target.assetId))throw new HttpError(400,"Use the exact native provider asset ID.");
  if(target.accountId){const {account}=await accountFor(env,user,brandId,target.accountId,admins);verifyDestination(account,target);}
  const topicDate=date(a.topicDate);if(topicDate>sydneyTime().date)throw new HttpError(400,"A future scheduled item is not an actual published receipt.");
  if(a.confirmed!==true)throw new HttpError(400,"Confirm the exact native publication evidence; recording it does not publish.");
  const url=safeUrl(a.url,target.channel),providerId=typeof a.providerId==="string"&&a.providerId.trim()?str(a.providerId,"providerId",150):null;
  if(a.url&&!url)throw new HttpError(400,"The receipt URL must be an actual credential-free provider URL.");
  if(!url&&!providerId)throw new HttpError(400,"Provide the actual provider URL or ID, not a constructed link.");
  const published=Date.parse(str(a.publishedAt,"publishedAt",50));if(!Number.isFinite(published)||published>Date.now())throw new HttpError(400,"Published time must be actual, no later than now, and on this topic's Sydney date.");
  let expiresAt:string|null=null;if(a.expiresAt!==null&&a.expiresAt!==undefined){const expiry=Date.parse(str(a.expiresAt,"expiresAt",50));if(!Number.isFinite(expiry)||expiry<=published)throw new HttpError(400,"Invalid observed Story expiry.");expiresAt=new Date(expiry).toISOString();}
  const contentKey=str(a.contentKey,"contentKey",120),title=str(a.title,"title",200),evidence=str(a.evidence,"evidence",2000);
  const slot=Number(a.slot??1);
  if(!Number.isSafeInteger(slot)||slot<1||(slot>5&&!uncappedOwner(env,user,brand)))throw new HttpError(400,"Choose an authorised positive slot.");
  let row=await env.DB.prepare("SELECT * FROM social_publish_items WHERE brand_id=? AND (content_key=? OR (topic_date=? AND slot=? AND extra_slot=?))").bind(brandId,contentKey,topicDate,...slotPair(slot)).first<PublishItem>();
  if(row?.policy_revision===-1){
    const manifest:PublishManifest=JSON.parse(await decrypt(row.encrypted,env.TOKEN_ENCRYPTION_KEY));
    const approved=manifest.targets[0];
    const d=await env.DB.prepare("SELECT * FROM social_publish_deliveries WHERE item_id=? AND channel='facebook_feed'").bind(row.id).first<Delivery>();
    if(!d||!target.accountId||!providerId||!url||!approved?.video||!approved.isAiGenerated||target.channel!=="facebook_feed"||
       approved.channel!==target.channel||approved.accountId!==target.accountId||approved.assetId!==target.assetId||
       d.account_id!==target.accountId||d.provider_id!==providerId||d.prepared_id!==providerId||row.content_key!==contentKey||
       row.topic_date!==topicDate||itemSlot(row)!==slot||manifest.title!==title||expiresAt!==null||
       a.mediaSha256!=null&&a.mediaSha256!==(row as PublishItem & {video_hash:string}).video_hash)
      throw new HttpError(409,"Exact recovery item, upload, account and native Reel evidence required.");
    const {account}=await accountFor(env,user,brandId,target.accountId,["owner"]);
    const live=await reconcilePublishing(env,await publishingGrant(env,account,target.channel),approved,null,providerId,d.prepared_id);
    const receipt={...recoveryReceipt(live,topicDate,url),evidence,assetId:account.asset_id,channel:target.channel,mediaSha256:(row as PublishItem & {video_hash:string}).video_hash};
    if(Date.parse(receipt.publishedAt!)!==published)throw new HttpError(409,"Actual provider publication time differs.");
    if(d.state==="published"&&d.receipt&&JSON.parse(d.receipt).url)return {itemId:row.id,state:d.state,receipt:JSON.parse(d.receipt),preserved:true};
    const warning=receipt.nativeAiDisclosure==="verified"?null:"ai_disclosure_"+receipt.nativeAiDisclosure;
    if(!await env.DB.prepare("UPDATE social_publish_deliveries SET state='published',stage='verified',receipt=?,error=?,updated_at=? WHERE id=? AND provider_id=? AND state IN ('unknown','published') AND receipt IS ? RETURNING id")
      .bind(JSON.stringify(receipt),warning,Date.now(),d.id,providerId,d.receipt).first())throw new HttpError(409,"Inspect the current recovery receipt.");
    await audit(env,brandId,user,"recovery_native_evidence",d.id,providerId);
    return {itemId:row.id,channel:target.channel,state:"published",receipt,error:warning,complete:!warning};
  }
  if(sydneyTime(published).date!==topicDate)throw new HttpError(400,"Published time must be on this topic's Sydney date.");
  if(row&&(row.content_key!==contentKey||row.topic_date!==topicDate||itemSlot(row)!==slot))throw new HttpError(409,"This Sydney date already belongs to another recorded topic.");
  if(!row){
    const manifest:PublishManifest={contentKey,topicDate,title,targets:[],imported:true,slot};const itemId=id(),at=Date.now(),days=Math.max(1,Math.min(365,Number(JSON.parse(brand.profile).retentionDays)||30));
    await env.DB.prepare("INSERT INTO social_publish_items (id,brand_id,content_key,topic_date,slot,extra_slot,revision,digest,encrypted,disposition,policy_revision,user_id,created_at,updated_at,expires_at) VALUES (?,?,?,?,?,?,1,?,?,'external_history',0,?,?,?,?)").bind(itemId,brandId,contentKey,topicDate,...slotPair(slot),await sha256Base64Url(JSON.stringify(manifest)),await encrypt(JSON.stringify(manifest),env.TOKEN_ENCRYPTION_KEY),user,at,at,at+days*86400000).run();
    row=(await env.DB.prepare("SELECT * FROM social_publish_items WHERE id=? AND brand_id=?").bind(itemId,brandId).first<PublishItem>())!;
  }
  const existing=await env.DB.prepare("SELECT * FROM social_publish_deliveries WHERE item_id=? AND channel=?").bind(row.id,target.channel).first<Delivery>();
  if(existing&&existing.account_id!==target.accountId)throw new HttpError(409,"The historical destination account does not match this item's ledger.");
  if(existing?.state==="publishing"&&existing.started_at&&Date.now()-existing.started_at<300000)throw new HttpError(409,"An active attempt must finish before importing its receipt.");
  if(existing&&["published","external_published"].includes(existing.state))return {itemId:row.id,channel:target.channel,state:existing.state,receipt:existing.receipt?JSON.parse(existing.receipt):null,preserved:true};
  const mediaSha256=a.mediaSha256===undefined||a.mediaSha256===null?null:str(a.mediaSha256,"mediaSha256",64);if(mediaSha256&&!/^[a-f0-9]{64}$/.test(mediaSha256))throw new HttpError(400,"Invalid recorded image hash.");
  const receipt:ProviderReceipt={providerId,url,publishedAt:new Date(published).toISOString(),verifiedAt:new Date().toISOString(),expiresAt,expiryState:isStory(target.channel)?["active","expired"].includes(String(a.expiryState))?a.expiryState as "active"|"expired":"unknown":"not_applicable",verification:"native_operator_record",method:"external_native_receipt",mediaSha256,altText:"unknown",evidence,assetId:target.assetId,channel:target.channel};
  const warnings=a.expiryState==="not_published"?["Contradictory legacy expiry state was ignored; the actual published receipt is retained."]:[];
  await env.DB.prepare("INSERT INTO social_publish_deliveries (id,item_id,account_id,channel,revision,state,stage,provider_id,receipt_key,receipt,updated_at) VALUES (?,?,?,?,?,'external_published','native_receipt',?,?,?,?) ON CONFLICT(item_id,channel) DO UPDATE SET state='external_published',stage='native_receipt',provider_id=excluded.provider_id,receipt_key=excluded.receipt_key,receipt=excluded.receipt,error=NULL,updated_at=excluded.updated_at").bind(existing?.id||id(),row.id,target.accountId,target.channel,row.revision,providerId,await sha256Base64Url(providerId||url!),JSON.stringify(receipt),Date.now()).run();
  await audit(env,brandId,user,"native_publication_receipt_recorded",row.id,target.channel);return {itemId:row.id,channel:target.channel,state:"external_published",receipt,warnings,publishedByThisCall:false};
}
