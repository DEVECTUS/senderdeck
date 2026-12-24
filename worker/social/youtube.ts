import { HttpError, requireUserId } from "../auth";
import { decrypt, encrypt, randomBase64Url, sha256Base64Url } from "../crypto";
import type { Env } from "../env";
import { oauthBrowserCookie, oauthBrowserRedirect, requireOAuthBrowser } from "../oauth-browser";
import { admins, assertSocialAccountActive, audit, brandFor, id, json, type History, type HistoryItem, type SocialAccount, type Thread } from "./model";

export const youtubeScope = "https://www.googleapis.com/auth/youtube.readonly";
export const manageScope = "https://www.googleapis.com/auth/youtube.force-ssl";
export const canManage = (account:SocialAccount) => account.provider==="youtube" && json<string[]>(account.permissions).includes(manageScope);
// Reuse the registered Google web-client callback; purpose-bound state routes
// YouTube before the mailbox handler without changing Gmail scopes or tokens.
const callbackPath = "/oauth/google/callback";
class YouTubeError extends HttpError {
  constructor(status: number, message: string, readonly reason: string) { super(status, message); }
}
type OAuthProgress = { stage: string; brandId?: string };
export function youtubeFailureResponse(error: unknown, progress: OAuthProgress = {stage: "request_validation"}) {
  const message = error instanceof HttpError ? error.message : "";
  const reason = error instanceof YouTubeError ? error.reason
    : message.includes("browser that started") ? "browser_required"
    : message.includes("expired or was already used") ? "expired"
    : message.includes("did not grant") ? "permission_required"
    : message.includes("did not return a YouTube channel") ? "no_channel"
    : error instanceof HttpError && error.status === 401 ? "signin_required"
    : ["token_exchange","channel_discovery","grant_storage","state_validation"].includes(progress.stage) ? progress.stage : "failed";
  // Never log OAuth URLs, codes, cookies, provider bodies or credentials.
  console.warn("YouTube connection failed", {stage: progress.stage, reason, status: error instanceof HttpError ? error.status : 500});
  const query = new URLSearchParams({connection: reason});
  if (progress.brandId) query.set("brand", progress.brandId);
  return new Response(null, {status:303,headers:{location:`/connect/youtube?${query}`,"cache-control":"no-store","referrer-policy":"no-referrer"}});
}
export function isYoutubeCallback(url:URL) {
  return url.pathname === "/oauth/social/youtube/callback" || (url.pathname === callbackPath && url.searchParams.get("state")?.startsWith("youtube:") === true);
}
export const publishedGap="Published replies only. Held and deleted comments are unavailable.";
const coverageGap = "Published video comments only. Held comments, spam, community posts and live chat are not included.";
type Channel = { id: string; name: string };
type Grant = { kind: "youtube"; accessToken: string; refreshToken?: string; expiresAt: number; scopes: string[]; channels: Channel[] };
type Comment = { id: string; snippet: { channelId?: string; videoId?: string; parentId?: string; authorDisplayName?: string; authorChannelId?: { value?: string }; textOriginal?: string; textDisplay?: string; publishedAt?: string; updatedAt?: string } };
type CommentThread = { id: string; snippet: { channelId: string; videoId?: string; totalReplyCount: number; topLevelComment: Comment } };
type Page<T> = { items: T[]; nextPageToken?: string };
function origin(env: Env) {
  const url = new URL(env.SOCIAL_PUBLIC_ORIGIN || "https://senderdeck.devectus.com.au");
  if (url.protocol !== "https:" || url.pathname !== "/" || url.username || url.password) throw new HttpError(503, "YouTube callback origin is not configured.");
  return url.origin;
}
function configured(env: Env) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) throw new HttpError(409, "Google OAuth must be configured and YouTube Data API v3 enabled before connecting a channel.");
}
async function googleToken(env: Env, params: Record<string, string>) {
  configured(env);
  const response = await fetch("https://oauth2.googleapis.com/token", { method: "POST", redirect: "manual", signal: AbortSignal.timeout(20000), headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!, ...params }) });
  // Workers support manual or follow only. Never forward credentials on redirects.
  if(response.status>=300 && response.status<400)throw new YouTubeError(502,"Unexpected Google token redirect.","token_failed");
  const body = await response.json() as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string };
  if (!response.ok || !body.access_token) throw new YouTubeError(response.status === 400 || response.status === 401 ? 401 : 502, "YouTube authorisation failed. Reconnect this channel; no mailbox permission was changed.", body.error === "invalid_client" ? "oauth_configuration" : body.error === "invalid_grant" ? "expired" : "token_failed");
  return body as typeof body & { access_token: string };
}
export async function api<T>(token: string, resource: "channels" | "playlistItems" | "videos" | "commentThreads" | "comments", params: Record<string, string>): Promise<Page<T>> {
  const url = new URL(`https://www.googleapis.com/youtube/v3/${resource}`);
  url.search = new URLSearchParams(params).toString();
  const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(20000), headers: { authorization: `Bearer ${token}` } });
  if(response.status>=300 && response.status<400)throw new YouTubeError(502,"Unexpected YouTube redirect.","channel_access_denied");
  const body = await response.json() as Page<T> & { error?: { errors?: { reason?: string }[] } };
  if (!response.ok) {
    const reason = body.error?.errors?.[0]?.reason;
    const message = response.status === 401 ? "YouTube authorisation expired. Reconnect this channel."
      : ["quotaExceeded", "dailyLimitExceeded", "rateLimitExceeded"].includes(reason || "") ? "YouTube quota or rate limit reached. Retry later; the comments were not checked."
      : reason === "accessNotConfigured" ? "Enable YouTube Data API v3 in the Google Cloud project before using this channel."
      : reason === "commentsDisabled" ? "Comments are disabled for this YouTube video."
      : "YouTube denied this read. Check API enablement, granted permissions and channel access.";
    throw new YouTubeError(response.status === 401 ? 401 : response.status === 403 ? 403 : 502, message,
      reason === "accessNotConfigured" ? "api_disabled" : reason === "youtubeSignupRequired" ? "no_channel" : response.status === 401 ? "token_failed" : ["quotaExceeded", "dailyLimitExceeded", "rateLimitExceeded"].includes(reason || "") ? "quota" : "channel_access_denied");
  }
  if (body.items === undefined && (body as {pageInfo?:{totalResults:number}}).pageInfo?.totalResults===0) return {...body,items:[]};
  if (!Array.isArray(body.items)) throw new HttpError(502, "YouTube returned an unexpected collection.");
  return body;
}
async function channels(token: string) {
  const result = await api<{ id: string; snippet: { title: string } }>(token, "channels", { part: "snippet", mine: "true", maxResults: "50" });
  // Each Google consent selects a YouTube identity; never bind a manually supplied channel.
  if (result.nextPageToken) throw new HttpError(409, "The channel list needs further selection in Google. Connect a single YouTube identity at a time.");
  return result.items.filter(c => /^UC[\w-]{22}$/.test(c.id)).map(c => ({ id: c.id, name: c.snippet.title }));
}
export async function youtubeOAuth(request: Request, env: Env): Promise<Response | null> {
  const progress: OAuthProgress = {stage:"request_validation"};
  try { return await performYoutubeOAuth(request, env, progress); }
  catch (error) {
    if (!isYoutubeCallback(new URL(request.url))) throw error;
    return youtubeFailureResponse(error, progress);
  }
}
async function performYoutubeOAuth(request: Request, env: Env, progress: OAuthProgress): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== "/oauth/social/youtube/start" && !isYoutubeCallback(url)) return null;
  if (request.method !== "GET") throw new HttpError(405, "Method not allowed.");
  configured(env);
  const user = await requireUserId(request, env);
  if (url.pathname.endsWith("/start")) {
    const brandId = url.searchParams.get("brand") || "";
    await brandFor(env, user, brandId, admins);
    const manage=url.searchParams.get("access")==="manage";
    const state = `youtube:${randomBase64Url()}`, verifier = randomBase64Url();
    const redirect = origin(env) + callbackPath;
    await env.DB.prepare("INSERT INTO social_grants (id,brand_id,user_id,encrypted,expires_at) VALUES (?,?,?,?,?)")
      .bind(`youtube-oauth:${await sha256Base64Url(state)}`, brandId, user, await encrypt(JSON.stringify({ kind: "youtube_oauth", verifier, redirect, manage }), env.TOKEN_ENCRYPTION_KEY), Date.now() + 600000).run();
    const authorization = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    authorization.search = new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID!, redirect_uri: redirect, response_type: "code", scope: manage ? youtubeScope+" "+manageScope : youtubeScope, access_type: "offline", include_granted_scopes: "false", prompt: "consent select_account", state, code_challenge: await sha256Base64Url(verifier), code_challenge_method: "S256" }).toString();
    return oauthBrowserRedirect(authorization.toString(), state);
  }
  const state = url.searchParams.get("state");
  progress.stage = "browser_validation";
  if (!state || state.length > 200) throw new HttpError(400, "Invalid YouTube OAuth state.");
  await requireOAuthBrowser(request, state);
  progress.stage = "state_validation";
  const row = await env.DB.prepare("DELETE FROM social_grants WHERE id=? AND user_id=? AND expires_at>? RETURNING brand_id,encrypted")
    .bind(`youtube-oauth:${await sha256Base64Url(state)}`, user, Date.now()).first<{ brand_id: string; encrypted: string }>();
  if (!row) throw new HttpError(409, "This YouTube connection expired or was already used. Start again.");
  progress.brandId = row.brand_id;
  await brandFor(env, user, row.brand_id, admins);
  const proof = json<{ kind: string; manage?:boolean; verifier: string; redirect: string }>(await decrypt(row.encrypted, env.TOKEN_ENCRYPTION_KEY));
  if (proof.kind !== "youtube_oauth" || proof.redirect !== origin(env) + url.pathname) throw new HttpError(403, "YouTube connection purpose mismatch.");
  const destination = new URL("/connect/youtube", origin(env)); destination.searchParams.set("brand", row.brand_id);
  if (url.searchParams.has("error") || !url.searchParams.get("code")) destination.searchParams.set("connection", "cancelled");
  else {
    progress.stage = "token_exchange";
    const token = await googleToken(env, { grant_type: "authorization_code", code: url.searchParams.get("code")!, code_verifier: proof.verifier, redirect_uri: proof.redirect });
    const scopes = (token.scope?.split(/\s+/) || []).filter(s=>s===youtubeScope || (proof.manage && s===manageScope));
    progress.stage = "scope_validation";
    if (!scopes.includes(youtubeScope) || (proof.manage && !scopes.includes(manageScope))) throw new HttpError(403, "Google did not grant requested YouTube access. No connection was saved.");
    progress.stage = "channel_discovery";
    const owned = await channels(token.access_token);
    if (!owned.length) throw new HttpError(409, "Google did not return a YouTube channel for this identity. Select the account or Brand Account that owns the channel.");
    const grantId = id();
    progress.stage = "grant_storage";
    const grant: Grant = { kind: "youtube", accessToken: token.access_token, refreshToken: token.refresh_token, expiresAt: Date.now() + (token.expires_in || 3600) * 1000, scopes, channels: owned };
    await env.DB.prepare("INSERT INTO social_grants (id,brand_id,user_id,encrypted,expires_at) VALUES (?,?,?,?,?)").bind(grantId, row.brand_id, user, await encrypt(JSON.stringify(grant), env.TOKEN_ENCRYPTION_KEY), Date.now() + 600000).run();
    destination.searchParams.set("grant", grantId);
  }
  return new Response(null, { status: 303, headers: { location: destination.toString(), "set-cookie": await oauthBrowserCookie(state, true), "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}
async function grantFor(env: Env, user: string, brandId: string, grantId: string) {
  await brandFor(env, user, brandId, admins);
  const row = await env.DB.prepare("SELECT encrypted FROM social_grants WHERE id=? AND brand_id=? AND user_id=? AND expires_at>?").bind(grantId, brandId, user, Date.now()).first<{ encrypted: string }>();
  if (!row) throw new HttpError(404, "YouTube channel selection expired or was not found.");
  const grant = json<Grant>(await decrypt(row.encrypted, env.TOKEN_ENCRYPTION_KEY));
  if (grant.kind !== "youtube") throw new HttpError(403, "This grant belongs to a different connection purpose.");
  return grant;
}
export async function youtubeAssets(env: Env, user: string, brandId: string, grantId: string) {
  return { channels: (await grantFor(env, user, brandId, grantId)).channels };
}
export async function youtubeSelect(env: Env, user: string, brandId: string, grantId: string, channelId: string) {
  const grant = await grantFor(env, user, brandId, grantId);
  const selected = grant.channels.find(c => c.id === channelId);
  if (!selected || !(await channels(grant.accessToken)).some(c => c.id === channelId)) throw new HttpError(403, "This channel is not authorised by the selected Google identity.");
  const existing = await env.DB.prepare("SELECT * FROM social_accounts WHERE provider='youtube' AND asset_id=?").bind(channelId).first<SocialAccount>();
  if (existing && existing.brand_id !== brandId) throw new HttpError(409, "This YouTube channel is already assigned to another brand. Its connection was preserved.");
  const readOnly=!grant.scopes.includes(manageScope);
  if (!grant.refreshToken && (!existing?.user_token || canManage(existing)===readOnly)) throw new HttpError(409, "Google did not provide offline access. Restart YouTube authorisation with consent; existing credentials were preserved.");
  const claimed=await env.DB.prepare("DELETE FROM social_grants WHERE id=? AND brand_id=? AND user_id=? AND expires_at>? RETURNING id").bind(grantId,brandId,user,Date.now()).first();
  if(!claimed)throw new HttpError(409,"YouTube channel selection expired. Restart Google authorisation.");
  const accountId = existing?.id || id();
  await env.DB.prepare("INSERT INTO social_accounts (id,brand_id,provider,asset_id,name,token,user_token,expires_at,permissions,status,validation,monitoring,created_at) VALUES (?,?,'youtube',?,?,?,?,?,?,'connected',?,'{}',?) ON CONFLICT(provider,asset_id) DO UPDATE SET name=excluded.name,token=excluded.token,user_token=excluded.user_token,expires_at=excluded.expires_at,permissions=excluded.permissions,status='connected',validation=excluded.validation,validated_at=NULL WHERE social_accounts.brand_id=excluded.brand_id")
    .bind(accountId, brandId, channelId, selected.name, await encrypt(grant.accessToken, env.TOKEN_ENCRYPTION_KEY), grant.refreshToken ? await encrypt(grant.refreshToken, env.TOKEN_ENCRYPTION_KEY) : existing!.user_token, grant.expiresAt, JSON.stringify(grant.scopes), JSON.stringify({ readOnly }), Date.now()).run();
  const saved = await env.DB.prepare("SELECT id,brand_id FROM social_accounts WHERE provider='youtube' AND asset_id=?").bind(channelId).first<{id:string;brand_id:string}>();
  if (!saved || saved.brand_id !== brandId || saved.id !== accountId) throw new HttpError(409, "Channel assignment changed. Reload before connecting.");

  await audit(env, brandId, user, "youtube_connected", accountId);
  return { accountId, channelId, readOnly };
}
export async function youtubeToken(env: Env, account: SocialAccount) {
  assertSocialAccountActive(account);
  if (account.provider !== "youtube" || !account.token || account.status === "revoked") throw new HttpError(409, "Reconnect the YouTube channel before reading comments.");
  if (!account.expires_at || account.expires_at > Date.now() + 60000) return decrypt(account.token, env.TOKEN_ENCRYPTION_KEY);
  if (!account.user_token) throw new HttpError(401, "YouTube access expired. Reconnect this channel.");
  const token = await googleToken(env, { grant_type: "refresh_token", refresh_token: await decrypt(account.user_token, env.TOKEN_ENCRYPTION_KEY) });
  const previous = account.token;
  account.token = await encrypt(token.access_token, env.TOKEN_ENCRYPTION_KEY);
  account.expires_at = Date.now() + (token.expires_in || 3600) * 1000;
  const saved=await env.DB.prepare("UPDATE social_accounts SET token=?,expires_at=? WHERE id=? AND provider='youtube' AND token=? AND paused=0 RETURNING id").bind(account.token, account.expires_at, account.id,previous).first();
  if(!saved) throw new HttpError(409,"YouTube connection changed. Refresh the channel.");
  return token.access_token;
}
export async function validateYoutube(env: Env, account: SocialAccount) {
  const token = await youtubeToken(env, account);
  if (!(await channels(token)).some(c => c.id === account.asset_id)) throw new HttpError(403, "The Google grant does not own this saved YouTube channel.");
  await api<CommentThread>(token, "commentThreads", { part: "snippet", allThreadsRelatedToChannelId: account.asset_id, maxResults: "1", textFormat: "plainText" });
  return { status: "connected", validation: { historyProbeVersion: 2, readOnly: !canManage(account), reads: { comments: true, messages: false } as Record<string,boolean>, tasks: [] as string[], probes: {} as Record<string,{state:"verified"|"unverified"|"failed";stage:string;reason:string}>, taskDiscovery: {source:"youtube_channels_mine",state:"returned",reason:"verified_channel_membership"}, errors: [] as string[], webhook: false, historyScope: "published_video_comments" }, details: { permissions: json<string[]>(account.permissions), expiresAt: account.expires_at } };
}
export async function cursor(env: Env, account: SocialAccount, scope: string, pageToken?: string) {
  return pageToken ? encrypt(JSON.stringify({ accountId: account.id, scope, pageToken, expiresAt: Date.now() + 900000 }), env.TOKEN_ENCRYPTION_KEY) : null;
}
export async function resume(env: Env, account: SocialAccount, scope: string, value?: string) {
  if (!value) return undefined;
  try {
    const decoded = json<{ accountId: string; scope: string; pageToken: string; expiresAt: number }>(await decrypt(value, env.TOKEN_ENCRYPTION_KEY));
    if (decoded.accountId !== account.id || decoded.scope !== scope || decoded.expiresAt <= Date.now() || typeof decoded.pageToken !== "string" || decoded.pageToken.length > 2000) throw new Error();
    return decoded.pageToken;
  } catch { throw new HttpError(400, "YouTube cursor expired or belongs to a different account or thread."); }
}
function item(comment: Comment): HistoryItem {
  const at = Date.parse(comment.snippet.publishedAt || "");
  return { id: comment.id, text: comment.snippet.textOriginal ?? comment.snippet.textDisplay ?? "", from: comment.snippet.authorChannelId?.value || "unknown", senderName: comment.snippet.authorDisplayName, at: Number.isFinite(at) ? at : null, attachments: false, ...(comment.snippet.parentId ? { parentId: comment.snippet.parentId } : {}) };
}
function verify(account: SocialAccount, thread: CommentThread) {
  if (thread.snippet.channelId !== account.asset_id || !thread.snippet.topLevelComment?.id) throw new HttpError(403, "YouTube comment thread does not belong to the selected channel.");
}
function source(thread: CommentThread) {
  return thread.snippet.videoId && /^[\w-]{11}$/.test(thread.snippet.videoId) ? `https://www.youtube.com/watch?v=${thread.snippet.videoId}&lc=${encodeURIComponent(thread.snippet.topLevelComment.id)}` : null;
}
export async function youtubeInbox(env: Env, account: SocialAccount, options: { cursor?: string; limit?: number; source?: string } = {}) {
  if (options.source && options.source !== "feed") throw new HttpError(400, "Advertising sources do not apply to YouTube.");
  const limit = options.limit ?? 20;
  if (!Number.isInteger(limit) || limit < 1 || limit > 20) throw new HttpError(400, "Choose a page size from 1 to 20.");
  const pageToken = await resume(env, account, "inbox", options.cursor);
  const page = await api<CommentThread>(await youtubeToken(env, account), "commentThreads", { part: "snippet", allThreadsRelatedToChannelId: account.asset_id, maxResults: String(limit), order: "time", textFormat: "plainText", ...(pageToken ? { pageToken } : {}) });
  const threads = page.items.map(thread => { verify(account, thread); const preview = item(thread.snippet.topLevelComment); return { providerId: thread.id, sourceUrl: source(thread), lastInboundAt: preview.at, context: { text: thread.snippet.videoId ? `Video ${thread.snippet.videoId}` : "Channel comment" }, preview: [preview], previewComplete: thread.snippet.totalReplyCount === 0, previewError: null }; });
  return { threads, nextCursor: await cursor(env, account, "inbox", page.nextPageToken), coverage: { complete: false, pages: 1, gaps: [coverageGap, ...(page.nextPageToken ? ["More comment pages are available."] : [])], sourceUrl: null }, source: "youtube_published_video_comments", ordering: "Top-level published comments by time; open a thread to read replies." };
}
export async function youtubeHistory(env: Env, account: SocialAccount, thread: Thread, value?: string): Promise<History> {
  const token = await youtubeToken(env, account);
  const scope = `thread:${thread.id}`;
  const pageToken = await resume(env, account, scope, value);
  const root = (await api<CommentThread>(token, "commentThreads", { part: "snippet", id: thread.provider_id, textFormat: "plainText" })).items[0];
  if (!root) throw new HttpError(404, "YouTube comment thread is no longer available.");
  verify(account, root);
  const top = item(root.snippet.topLevelComment);
  const replies = root.snippet.totalReplyCount > 0 ? await api<Comment>(token, "comments", { part: "snippet", parentId: top.id, textFormat: "plainText", maxResults: "50", ...(pageToken ? { pageToken } : {}) }) : { items: [] } as Page<Comment>;
  if (replies.items.some(r => r.snippet.parentId !== top.id)) throw new HttpError(403, "YouTube returned a reply for a different thread.");
  const nextCursor = await cursor(env, account, scope, replies.nextPageToken);
  return { items: [top, ...replies.items.map(item)], target: top.id, owned: true, nextCursor, lastInboundAt: Math.max(top.at || 0, ...replies.items.map(r => item(r).at || 0)) || null, coverage: { complete: false, pages: root.snippet.totalReplyCount > 0 ? 2 : 1, gaps: [publishedGap, ...(pageToken || replies.items.length!==root.snippet.totalReplyCount ? ["Reply history is incomplete."] : []), ...(nextCursor ? ["More replies are available."] : [])], sourceUrl: source(root) } };
}
