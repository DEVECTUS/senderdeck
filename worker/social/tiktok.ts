import { HttpError, requireUserId } from "../auth";
import { decrypt, encrypt, randomBase64Url, sha256Base64Url } from "../crypto";
import type { Env } from "../env";
import { oauthBrowserRedirect, requireOAuthBrowser } from "../oauth-browser";
import { admins, brandFor, assertSocialAccountActive, id, type SocialAccount, type HistoryItem } from "./model";

const apiRoot = "https://business-api.tiktok.com/open_api/v1.3/";
const callback = "/oauth/social/tiktok/callback";
const accountReads = ["user.info.basic","user.info.username","video.list","comment.list"];
function includesAccountReads(scope:string) {
  const granted = new Set(scope.split(/[ ,]+/));
  return accountReads.every(read => granted.has(read));
}

export async function tiktokProvider<T>(path: string, init: RequestInit): Promise<T> {
  const response = await fetch(apiRoot + path, {...init, redirect:"error", signal:AbortSignal.timeout(15000)});
  const body = await response.json() as {code?: number; data?: T; error?: string} & T;
  if (!response.ok || body.error || (body.code !== undefined && body.code !== 0))
    throw new HttpError(409, "TikTok declined the request. Check the account’s permissions and app approval.");
  return body.data ?? body;
}

function read<T>(resource: string, token: string, businessId: string, params: Record<string,string> = {}) {
  const query = new URLSearchParams({business_id:businessId,...params});
  return tiktokProvider<T>("business/" + resource + "/?" + query, {headers:{"Access-Token":token}});
}

export function tiktokAuthUrl(env: Env, publish = false) {
  if (!env.TIKTOK_APP_ID || !env.TIKTOK_APP_SECRET || !env.TIKTOK_ACCOUNT_AUTH_URL) return null;
  try {
    const auth = new URL(env.TIKTOK_ACCOUNT_AUTH_URL);
    const redirect = new URL(callback,env.SOCIAL_PUBLIC_ORIGIN || "https://senderdeck.devectus.com.au");
    const params = auth.searchParams;
    if (auth.origin !== "https://www.tiktok.com" || !/^\/v2\/auth\/authorize\/?$/.test(auth.pathname) ||
        auth.username || auth.password || params.get("client_key") !== env.TIKTOK_APP_ID ||
        params.get("response_type") !== "code" || params.get("redirect_uri") !== redirect.href ||
        !includesAccountReads(params.get("scope") || "")) return null;
    // Only add the verified video permission after explicit account-holder opt-in.
    const scope = env.TIKTOK_VIDEO_PUBLISH_SCOPE;
    if (publish && (env.SOCIAL_PUBLISH_ENABLED !== "true" || !scope ||
      !/^video\.publish(\.user)?$/.test(scope) || !params.get("scope")!.split(/[ ,]+/).includes(scope))) return null;
    const consent = new URL(auth.pathname,auth.origin);
    consent.search = new URLSearchParams({client_key:env.TIKTOK_APP_ID,scope:publish ? [...accountReads,scope].join(",") : accountReads.join(","),response_type:"code",redirect_uri:redirect.href}).toString();
    return consent;
  } catch { return null; }
}

export async function tiktokOAuth(request: Request, env: Env) {
  const url = new URL(request.url);
  if (!["/oauth/social/tiktok/start",callback].includes(url.pathname)) return null;
  if (request.method !== "GET") throw new HttpError(405,"Method not allowed.");
  const user = await requireUserId(request,env);
  const redirect = new URL(callback,env.SOCIAL_PUBLIC_ORIGIN || "https://senderdeck.devectus.com.au");
  if (url.origin !== redirect.origin) throw new HttpError(400,"Use the SenderDeck connection domain.");
  const result = new URL("/connect/tiktok",redirect);
  const finish = (status:string) => {
    result.searchParams.set("connection",status);
    return new Response(null,{status:303,headers:{location:result.href,"cache-control":"no-store","referrer-policy":"no-referrer"}});
  };
  const auth = tiktokAuthUrl(env);
  if (!auth) return finish("setup");
  if (url.pathname.endsWith("/start")) {
    const publish = url.searchParams.get("publish")==="1";
    const consent = publish ? tiktokAuthUrl(env,true) : auth;
    if (!consent) return finish("permissions");
    const brand = url.searchParams.get("brand") || "";
    await brandFor(env,user,brand,admins);
    const state = randomBase64Url();
    consent.searchParams.set("state",state);
    await env.DB.prepare("INSERT INTO social_grants (id,brand_id,user_id,encrypted,expires_at) VALUES (?,?,?,?,?)")
      .bind("tiktok:"+await sha256Base64Url(state),brand,user,await encrypt(JSON.stringify({redirect:redirect.href,publish}),env.TOKEN_ENCRYPTION_KEY),Date.now()+600000).run();
    return oauthBrowserRedirect(consent.href,state);
  }
  let stage = "expired";
  try {
    const state = url.searchParams.get("state") || "";
    await requireOAuthBrowser(request,state);
    const grant = await env.DB.prepare("DELETE FROM social_grants WHERE id=? AND user_id=? AND expires_at>? RETURNING brand_id,encrypted")
      .bind("tiktok:"+await sha256Base64Url(state),user,Date.now()).first<{brand_id:string;encrypted:string}>();
    if (!grant) return finish(stage);
    const pending=JSON.parse(await decrypt(grant.encrypted,env.TOKEN_ENCRYPTION_KEY));
    if (pending.redirect!==redirect.href || !tiktokAuthUrl(env,pending.publish)) return finish(stage);
    await brandFor(env,user,grant.brand_id,admins);
    result.searchParams.set("brand",grant.brand_id);
    const code = url.searchParams.get("auth_code") || url.searchParams.get("code");
    if (!code || url.searchParams.has("error")) return finish("cancelled");
    stage = "token";
    const grantToken = await tiktokProvider<{access_token:string;open_id:string;expires_in:number;scope?:string}>("tt_user/oauth2/token/",{
      method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({client_id:env.TIKTOK_APP_ID,client_secret:env.TIKTOK_APP_SECRET,auth_code:code,grant_type:"authorization_code",redirect_uri:redirect.href})
    });
    if (!grantToken.access_token || !grantToken.open_id || !(grantToken.expires_in>0)) return finish(stage);
    if (grantToken.scope != null && !includesAccountReads(String(grantToken.scope))) return finish("permissions");
    const permissions = String(grantToken.scope || "").split(/[ ,]+/).filter(s=>accountReads.includes(s) || (pending.publish && s===env.TIKTOK_VIDEO_PUBLISH_SCOPE));
    if (pending.publish && !permissions.includes(env.TIKTOK_VIDEO_PUBLISH_SCOPE!)) return finish("permissions");
    stage = "profile";
    const profile = await read<{username?:string;display_name?:string}>("get",grantToken.access_token,grantToken.open_id,{fields:JSON.stringify(["username","display_name"])});
    const name = profile.username || profile.display_name;
    if (!name) return finish(stage);
    stage = "save";
    const saved = await env.DB.prepare("INSERT INTO social_accounts (id,brand_id,provider,asset_id,name,token,expires_at,permissions,status,validation,monitoring,created_at) VALUES (?,?,'tiktok',?,?,?,?,?,'connected','{}','{}',?) ON CONFLICT(provider,asset_id) DO UPDATE SET name=excluded.name,token=excluded.token,expires_at=excluded.expires_at,permissions=excluded.permissions,status='connected',validation='{}',validated_at=NULL WHERE social_accounts.brand_id=excluded.brand_id RETURNING id")
      .bind(id(),grant.brand_id,grantToken.open_id,name,await encrypt(grantToken.access_token,env.TOKEN_ENCRYPTION_KEY),Date.now()+1000*grantToken.expires_in,JSON.stringify(permissions),Date.now()).first();
    if (!saved) return finish("assigned");
    return finish("connected");
  } catch {return finish(stage);}
}

export async function tiktokAccess(env:Env, account:SocialAccount) {
  assertSocialAccountActive(account);
  if (!account.token || !account.expires_at || account.expires_at <= Date.now()) throw new HttpError(409,"Reconnect TikTok to renew access.");
  return decrypt(account.token,env.TOKEN_ENCRYPTION_KEY);
}

async function pageCursor(env:Env, account:SocialAccount, resource:string, value?:string) {
  if (!value) return "0";
  try {
    const data = JSON.parse(await decrypt(value,env.TOKEN_ENCRYPTION_KEY));
    if (data.account!==account.id || data.resource!==resource || !/^\d+$/.test(data.cursor)) throw new Error();
    return String(data.cursor);
  } catch {throw new HttpError(400,"Invalid TikTok page.");}
}

type Page = {cursor?:number;has_more:boolean};
async function next(env:Env,account:SocialAccount,resource:string,page:Page) {
  if (!page.has_more) return null;
  if (!Number.isSafeInteger(page.cursor)) throw new HttpError(502,"TikTok returned an invalid page.");
  return encrypt(JSON.stringify({account:account.id,resource,cursor:page.cursor}),env.TOKEN_ENCRYPTION_KEY);
}

export async function tiktokComments(env:Env, account:SocialAccount, video:string, value?:string) {
  const token = await tiktokAccess(env,account);
  const page = await read<Page & {comments:{comment_id:string;video_id:string;text:string;display_name:string;user_id:string;create_time:string;parent_comment_id?:string}[]}>("comment/list",token,account.asset_id,{video_id:video,cursor:await pageCursor(env,account,video,value)});
  if (!Array.isArray(page.comments) || page.comments.some(c=>c.video_id!==video)) throw new HttpError(502,"TikTok returned an unexpected comment page.");
  const items:HistoryItem[] = page.comments.map(c=>({id:c.comment_id,text:c.text,from:c.user_id,senderName:c.display_name,at:Number(c.create_time)*1000 || null,attachments:false,parentId:c.parent_comment_id}));
  return {items,target:video,owned:true,lastInboundAt:Math.max(0,...items.map(i=>i.at||0))||null,nextCursor:await next(env,account,video,page),coverage:{complete:false,pages:1,gaps:["Comments returned for this video. Replies may require additional access."],sourceUrl:null}};
}

export async function tiktokInbox(env:Env,account:SocialAccount,options:{cursor?:string;limit?:number;source?:string}) {
  if (options.source && options.source!=="feed") throw new HttpError(400,"Select organic videos for TikTok.");
  const limit=options.limit??10;
  if (!Number.isInteger(limit)||limit<1||limit>20) throw new HttpError(400,"Choose 1–20 videos.");
  const page = await read<Page & {videos:{item_id:string}[]}>("video/list",await tiktokAccess(env,account),account.asset_id,{cursor:await pageCursor(env,account,"videos",options.cursor),max_count:String(Math.min(limit,5)),fields:JSON.stringify(["item_id"])});
  if (!Array.isArray(page.videos)) throw new HttpError(502,"TikTok returned an unexpected video page.");
  const threads = await Promise.all(page.videos.map(async video=>{
    if (!/^\d+$/.test(video.item_id)) throw new HttpError(502,"TikTok returned an invalid video.");
    const history=await tiktokComments(env,account,video.item_id);
    return {providerId:video.item_id,sourceUrl:null,context:{text:"TikTok video "+video.item_id},lastInboundAt:history.lastInboundAt,preview:history.items,previewComplete:!history.nextCursor,previewError:null};
  }));
  return {threads,nextCursor:await next(env,account,"videos",page),coverage:{complete:false,pages:1,gaps:["Comments on this page of owned videos."]},coverageDiagnostics:undefined,source:"tiktok_owned_videos",ordering:"Videos returned by TikTok."};
}
