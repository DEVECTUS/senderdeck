import { HttpError } from "../auth";
import { decrypt, encrypt, sha256Base64Url } from "../crypto";
import type { Env } from "../env";
import { accountFor, admins, brandFor, str, type SocialAccount } from "./model";
import { mediaFor, providerMediaUrl } from "./publishing-media";
import { tiktokAccess, tiktokAuthUrl, tiktokProvider } from "./tiktok";

function authorised(env:Env, account:SocialAccount) {
  return account.provider==="tiktok" && account.status==="connected" && !account.paused &&
    !JSON.parse(account.monitoring || "{}").publishingDisabled &&
    (account.expires_at ?? 0)>Date.now() && !!account.token &&
    JSON.parse(account.permissions).includes(env.TIKTOK_VIDEO_PUBLISH_SCOPE);
}

// Only dispatched through the same-origin signed-in portal, never by an inbox tool.
export async function tiktokVideo(env:Env,user:string,a:Record<string,unknown>) {
  if (!tiktokAuthUrl(env,true)) throw new HttpError(409,"TikTok video publishing is unavailable.");
  const brandId=str(a.brandId,"brandId",100);
  if (a.operation==="accounts") {
    await brandFor(env,user,brandId,admins);
    const rows=await env.DB.prepare("SELECT * FROM social_accounts WHERE brand_id=? AND provider='tiktok'").bind(brandId).all<SocialAccount>();
    return {accounts:rows.results.filter(row=>authorised(env,row)).map(({id,name,asset_id})=>({id,name,assetId:asset_id}))};
  }
  const {account}=await accountFor(env,user,brandId,str(a.accountId,"accountId",100),admins);
  if (!authorised(env,account) || account.asset_id!==a.assetId) throw new HttpError(409,"Reconnect this TikTok account with publishing enabled.");
  const token=await tiktokAccess(env,account);
  const hash=str(a.sha256,"sha256",64);
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new HttpError(400,"Invalid video hash.");
  // Claim the account and file before the first POST. A lost response must never trigger a second post.
  const key="tt-video:"+await sha256Base64Url(JSON.stringify([brandId,account.asset_id,hash]));
  const headers={"Access-Token":token};
  if (a.operation==="status") {
    const row=await env.DB.prepare("SELECT encrypted FROM social_grants WHERE id=? AND brand_id=? AND expires_at>?").bind(key,brandId,Date.now()).first<{encrypted:string}>();
    if (!row) throw new HttpError(404,"No recent upload found for this account and video.");
    const share=await decrypt(row.encrypted,env.TOKEN_ENCRYPTION_KEY);
    if (!share) return {state:"unknown"};
    const params=new URLSearchParams({business_id:account.asset_id,publish_id:share});
    const result=await tiktokProvider<{status:string;post_ids?:string[]}>("business/publish/status/?"+params,{headers});
    const postId=result.post_ids?.[0];
    if (result.status==="PUBLISH_COMPLETE" && typeof postId==="string" && /^\d+$/.test(postId)) return {state:"published",postId};
    return {state:result.status==="FAILED"?"failed":"processing"};
  }
  if (a.operation!=="publish" || a.confirmed!==true || typeof a.caption!=="string" || a.caption.length>2200 ||
      typeof a.promotional!=="boolean" || typeof a.comments!=="boolean" || typeof a.ai!=="boolean")
    throw new HttpError(400,"Review the video, disclosures and caption before confirming publication.");
  const media=await mediaFor(env,brandId,str(a.mediaId,"mediaId",100));
  if (media.user_id!==user || media.mime!=="video/mp4" || media.sha256!==hash || media.expires_at<Date.now()+1800000)
    throw new HttpError(409,"Choose your own freshly uploaded MP4.");
  const video_url=await providerMediaUrl(env,media);
  const body=JSON.stringify({business_id:account.asset_id,video_url,post_info:{
    caption:a.caption,is_brand_organic:a.promotional,is_branded_content:false,
    disable_comment:!a.comments,disable_duet:true,disable_stitch:true,is_ai_generated:a.ai
  }});
  const pending=await encrypt("",env.TOKEN_ENCRYPTION_KEY);
  const claim=await env.DB.prepare("INSERT INTO social_grants (id,brand_id,user_id,encrypted,expires_at) VALUES (?,?,?,?,?) ON CONFLICT(id) DO NOTHING RETURNING id")
    .bind(key,brandId,user,pending,media.expires_at).first();
  if (!claim) return {state:"existing"};
  try {
    const result=await tiktokProvider<{share_id:string}>("business/video/publish/",{method:"POST",headers:{...headers,"Content-Type":"application/json"},body});
    if (typeof result.share_id!=="string" || !result.share_id) return {state:"unknown"};
    const saved=await env.DB.prepare("UPDATE social_grants SET encrypted=? WHERE id=? AND encrypted=? RETURNING id")
      .bind(await encrypt(result.share_id,env.TOKEN_ENCRYPTION_KEY),key,pending).first();
    return {state:saved?"processing":"unknown"};
  } catch { return {state:"unknown"}; }
}
