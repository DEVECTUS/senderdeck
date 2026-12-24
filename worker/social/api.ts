import { tiktokAuthUrl, tiktokOAuth } from "./tiktok";
import { tiktokVideo } from "./tiktok-video";
import { brandImage } from "./brand-image";
import {metaPublishingCallback} from "./publishing-meta";
import { youtubeUpload } from "./youtube-video";
import { isYoutubeCallback, youtubeOAuth, youtubeFailureResponse } from "./youtube";
import { servePublishingMedia } from "./publishing-media";
import { linkedInPublishingCallback } from "./publishing-linkedin";
import { coexistenceSetup, startCoexistence, completeCoexistence, coexistenceStatus, resumeCoexistence } from "./whatsapp-coexistence";
import { HttpError, requireUserId } from "../auth";
import type { Env } from "../env";
import { capabilities, platformStatus } from "./meta";
import type { SocialAccount } from "./model";
import { oauthCallback, portfolioPages, socialRedirect } from "./oauth";
import { socialAction } from "./service";
import { equalSecret, limitedBody, runHostedMaintenance, metaDeletion, receiveMeta } from "./webhooks";
import { checkOperatorApp, customerSetup, operatorSetup } from "./setup";
import { operatorCsrf, resolveMetaSecrets, saveMetaSecrets, verifyOperatorWrite } from "./config";
import { configurePageWebhook, copyWebhookToken } from "./webhook-setup";

// Read the directory in one snapshot. Detailed diagnostics stay on the manage screen.
export async function connectionDirectory(env: Env, user: string, inboxBrand?:string) {
  const [[customers, brands, accounts, recent], configured] = await Promise.all([env.DB.batch([
    env.DB.prepare(`SELECT c.id,c.name,m.role FROM social_customers c JOIN social_members m
      ON m.customer_id=c.id WHERE m.user_id=? ORDER BY c.name`).bind(user),
    env.DB.prepare(`SELECT b.id,b.name,b.customer_id,m.role FROM social_brands b JOIN social_members m
      ON m.customer_id=b.customer_id WHERE m.user_id=? ORDER BY b.name`).bind(user),
    env.DB.prepare(`SELECT a.id,a.brand_id,a.provider,a.asset_id,a.parent_id,a.name,a.paused,a.status,a.expires_at,
      a.permissions,a.validated_at,a.validation FROM social_accounts a
      JOIN social_brands b ON b.id=a.brand_id JOIN social_members m ON m.customer_id=b.customer_id
      WHERE m.user_id=? AND (a.provider!='email' OR EXISTS
        (SELECT 1 FROM email_accounts e WHERE e.id=a.asset_id AND e.user_id=?)) ORDER BY a.name`).bind(user,user),
    ...(inboxBrand===undefined?[]:[env.DB.prepare(`SELECT t.id,t.account_id,t.provider_id,t.kind,t.status,t.last_inbound_at
      FROM social_threads t JOIN social_accounts a ON a.id=t.account_id
      JOIN social_brands b ON b.id=a.brand_id JOIN social_members m ON m.customer_id=b.customer_id
      WHERE m.user_id=? AND (?='' OR b.id=?) AND a.paused=0 AND a.status IN ('connected','limited')
        AND a.provider IN ('facebook','instagram') AND t.kind='message'
      ORDER BY coalesce(t.last_inbound_at,t.updated_at) DESC LIMIT 60`).bind(user,inboxBrand,inboxBrand)]),
  ]), resolveMetaSecrets(env)]);
  const directory = new Map<string, unknown[]>();
  for (const row of accounts.results as SocialAccount[]) {
    const { id, provider, asset_id, name, paused, status, expires_at } = row;
    const { messages, comments, replyComments, messageCheck, messageBlockers, needsValidation, validationState, lastValidatedAt, validationFreshUntil } = capabilities(configured, row);
    const list = directory.get(row.brand_id) ?? [];
    list.push({ id, provider, asset_id, name, paused, status, expires_at,
      ...(recent && messages==="available" && validationState==="current" && !paused ?
        {recent:(recent.results as {account_id:string}[]).filter(t=>t.account_id===id).slice(0,10)}:{}),
      capabilities: { messages, comments, replyComments, messageCheck, messageBlockers, needsValidation, validationState, lastValidatedAt, validationFreshUntil } });
    directory.set(row.brand_id, list);
  }
  return { tiktokConfigured: !!tiktokAuthUrl(env), customers: customers.results, brands: brands.results, directory: Object.fromEntries(directory) };
}

export async function handleSocial(request: Request, env: Env, defer: (p: Promise<unknown>) => void): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  const youtubeCallback = isYoutubeCallback(new URL(request.url));
  if (!path.startsWith("/api/social") && !path.startsWith("/oauth/social/") && !youtubeCallback) return null;
  try {
    if (path === "/api/social/brand-image" && request.method === "GET") {
      return await brandImage(env, await requireUserId(request, env), new URL(request.url).searchParams.get("brand") || "");
    }
    if(path==="/api/social/youtube/upload"){
      if(request.method!=="POST"||request.headers.get("origin")!==new URL(request.url).origin)throw new HttpError(403,"Same-origin POST required.");
      const user=await requireUserId(request,env);
      let data:Record<string,unknown>|undefined;
      if(request.headers.get("content-type")==="application/json"){
        try{data=JSON.parse(await limitedBody(request,32768));}catch{throw new HttpError(400,"Invalid video settings.");}
        if(!data||typeof data!=="object"||Array.isArray(data))throw new HttpError(400,"Video settings required.");
      }else if(request.headers.get("content-type")!=="application/octet-stream")throw new HttpError(400,"Video bytes required.");
      return Response.json(await youtubeUpload(env,user,request,data),{headers:{"cache-control":"no-store"}});
    }
    const publishingMedia=await servePublishingMedia(request,env);if(publishingMedia)return publishingMedia;
    if (path === "/api/social/operator/secrets" && request.method === "POST") return Response.json(await saveMetaSecrets(request, env), {headers:{"cache-control":"no-store"}});
    if (path === "/api/social/operator/setup" && request.method === "GET") {
      const csrfToken = await operatorCsrf(request, env);
      return Response.json({...await operatorSetup(env, await requireUserId(request, env)), csrfToken, maintenanceCsrfToken:await operatorCsrf(request,env,"maintenance-run"), webhookCsrfToken:await operatorCsrf(request,env,"webhook-setup")}, {headers:{"cache-control":"no-store"}});
    }
    if (["/api/social/operator/webhook", "/api/social/operator/webhook-copy"].includes(path) && request.method === "POST") {
      if ((await limitedBody(request,64)).trim() !== "{}") throw new HttpError(400,"This operation accepts no custom URLs, fields or credentials.");
      return Response.json(await (path.endsWith("-copy") ? copyWebhookToken(request,env) : configurePageWebhook(request,env)), {headers:{"cache-control":"private, no-store","pragma":"no-cache"}});
    }
    if (path === "/api/social/operator/maintenance" && request.method === "POST") {
      const user=await verifyOperatorWrite(request,env,"maintenance-run");
      if ((await limitedBody(request,64)).trim() !== "{}") throw new HttpError(400,"This operation accepts no settings or customer arguments.");
      const result=await runHostedMaintenance(await resolveMetaSecrets(env),"operator");
      await env.DB.prepare("INSERT INTO social_platform_audit (id,user_id,action,keys,created_at) VALUES (?,?,'maintenance_run','[]',?)").bind(crypto.randomUUID(),user.userId,Date.now()).run();
      return Response.json(result,{headers:{"cache-control":"no-store"}});
    }
    if (path === "/api/social/operator/check" && request.method === "POST") {
      if (request.headers.get("origin") !== new URL(request.url).origin) throw new HttpError(403, "Same-origin request required.");
      return Response.json(await checkOperatorApp(env, await requireUserId(request, env)), {headers:{"cache-control":"no-store"}});
    }
    const tik = await tiktokOAuth(request,env);
    if (tik) return tik;
    // Browser actions resolve their own configuration after authentication.
    if (path !== "/api/social") env = await resolveMetaSecrets(env);
    const youtube = await youtubeOAuth(request, env); if (youtube) return youtube;
    if (path === "/api/social/status" && request.method === "GET") return Response.json(platformStatus(env), {headers: {"cache-control": "no-store"}});
    if (path === "/api/social/setup" && request.method === "GET") {
      const user = await requireUserId(request, env);
      const brandId = new URL(request.url).searchParams.get("brandId") || "";
      return Response.json(await customerSetup(env, user, brandId), {headers:{"cache-control":"no-store"}});
    }
    if (path === "/api/social/webhooks/meta") return await receiveMeta(request, env, defer);
    if (["/api/social/meta/deauthorize", "/api/social/meta/delete"].includes(path)) return await metaDeletion(request, env);
    if (path === "/api/social/maintenance/cloud") {
      if (request.method !== "POST") throw new HttpError(405, "Method not allowed.");
      if (!env.SOCIAL_CLOUD_MAINTENANCE_TOKEN || env.SOCIAL_SCHEDULER_ENABLED !== "true" || !equalSecret(request.headers.get("authorization") || "", `Bearer ${env.SOCIAL_CLOUD_MAINTENANCE_TOKEN}`)) throw new HttpError(401, "Scheduler authentication required.");
      // Dedicated key and route: caller-controlled headers cannot select source.
      return Response.json(await runHostedMaintenance(env,"cloud_cron"));
    }
    if (path === "/api/social/maintenance") {
      if (request.method !== "POST") throw new HttpError(405, "Method not allowed.");
      if (!env.SOCIAL_MAINTENANCE_TOKEN || env.SOCIAL_SCHEDULER_ENABLED !== "true" || !equalSecret(request.headers.get("authorization") || "", `Bearer ${env.SOCIAL_MAINTENANCE_TOKEN}`)) throw new HttpError(401, "Scheduler authentication required.");
      const source=request.headers.get("x-senderdeck-maintenance-source");
      return Response.json(await runHostedMaintenance(env,source === "github_schedule" || source === "github_dispatch" || source === "github_scheduled_dispatch" ? source : "external"));
    }
    const metaPublishing=await metaPublishingCallback(request,env);if(metaPublishing)return metaPublishing;
    const linkedIn=await linkedInPublishingCallback(request,env);if(linkedIn)return linkedIn;
    const oauth = await oauthCallback(request, env); if (oauth) return oauth;
    if (path === "/api/social/whatsapp/coexistence/setup" && request.method === "GET") {
      await requireUserId(request, env);
      return Response.json(coexistenceSetup(env), {headers:{"cache-control":"no-store"}});
    }
    if (path.startsWith("/api/social/whatsapp/coexistence/") && request.method === "POST") {
      if (request.headers.get("origin") !== new URL(request.url).origin || !request.headers.get("content-type")?.startsWith("application/json")) throw new HttpError(403,"Same-origin JSON request required.");
      const user = await requireUserId(request, env);
      let args: Record<string,unknown>;
      try { args=JSON.parse(await limitedBody(request,16384)); } catch { throw new HttpError(400,"Invalid onboarding request."); }
      if (!args || typeof args !== "object" || Array.isArray(args)) throw new HttpError(400,"Invalid onboarding request.");
      const brandId = typeof args.brandId === "string" ? args.brandId : "";
      const result = path.endsWith("/start") ? await startCoexistence(env,user,brandId,args.phone,args.confirmed)
        : path.endsWith("/complete") ? await completeCoexistence(env,user,args)
        : path.endsWith("/resume") ? await resumeCoexistence(env,user,brandId,typeof args.accountId === "string"?args.accountId:"",args.confirmed)
        : path.endsWith("/status") ? await coexistenceStatus(env,user,brandId,typeof args.accountId === "string"?args.accountId:"")
        : null;
      if(!result)throw new HttpError(404,"Unknown onboarding operation.");
      return Response.json(result,{headers:{"cache-control":"no-store"}});
    }
    if (path !== "/api/social" || request.method !== "POST") throw new HttpError(404, "Social route not found.");
    // Browser cookies cannot authorise cross-origin writes. MCP has a separate OAuth bearer flow.
    if (request.headers.get("origin") !== new URL(request.url).origin || !request.headers.get("content-type")?.startsWith("application/json")) throw new HttpError(403, "Same-origin JSON request required.");
    const user = await requireUserId(request, env);
    let body: {action?: string; args?: Record<string, unknown>};
    try { body = JSON.parse(await limitedBody(request, 65536)); } catch (error) { if (error instanceof HttpError) throw error; throw new HttpError(400, "Invalid JSON request."); }
    if (!body || typeof body.action !== "string" || !body.action.startsWith("social_") || !body.args || typeof body.args !== "object" || Array.isArray(body.args)) throw new HttpError(400, "Invalid social operation.");
    if (body.action === "social_portfolio_pages") {
      const {brandId, grantId} = body.args;
      if (typeof brandId !== "string" || typeof grantId !== "string") throw new HttpError(400,"Choose a brand and sign in to Meta.");
      return Response.json(await portfolioPages(await resolveMetaSecrets(env),user,brandId,grantId),{headers:{"cache-control":"no-store"}});
    }
    if (body.action === "social_tiktok_video") {
      return Response.json(await tiktokVideo(env,user,body.args),{headers:{"cache-control":"no-store"}});
    }
    const result = body.action === "social_workspace_list" && body.args.directory === true
      ? await connectionDirectory(env, user,typeof body.args.inboxBrand==="string"?body.args.inboxBrand:undefined).catch(() => socialAction(body.action!, {}, env, user))
      : await socialAction(body.action, body.args, env, user);
    return Response.json(result, {headers: {"cache-control": "no-store"}});
  } catch (error) {
    if (youtubeCallback) return youtubeFailureResponse(error);
    // Only a verified lease collision is retryable. Configuration/authentication
    // failures must never masquerade as successful maintenance or busy work.
    if ((path === "/api/social/maintenance" || path === "/api/social/maintenance/cloud") && error instanceof HttpError && error.status === 409 && error.message === "Hosted maintenance is already running. Refresh readiness shortly.") {
      return Response.json({error:"Hosted maintenance is already running."}, {status:409,headers:{"cache-control":"no-store","retry-after":"30","x-senderdeck-maintenance-state":"busy"}});
    }
    if (path === "/oauth/social/linkedin/callback") {
      console.warn("LinkedIn publishing callback failed", {stage: "request_validation", status: error instanceof HttpError ? error.status : 500});
      return socialRedirect(env,"/publishing?connection=failed");
    }
    if (path === "/oauth/social/publishing/meta/callback") return socialRedirect(env,"/publishing?connection=failed");
    if (["/oauth/social/meta/callback", "/oauth/social/whatsapp/callback"].includes(path)) return socialRedirect(env,`/connect/meta?connection=${error instanceof HttpError&&error.status===401?"restart_required":"failed"}${path.includes("/whatsapp/") ? "&provider=whatsapp" : ""}`);
    return Response.json({error: error instanceof HttpError ? error.message : "The social operation could not be completed."}, {status: error instanceof HttpError ? error.status : 500, headers: {"cache-control": "no-store"}});
  }
}
