import { decrypt } from "../crypto";
import type { Env } from "../env";
import { graph } from "./meta";

// Keep provider credentials and signed CDN links out of the browser.
export async function brandImage(env: Env, user: string, brandId: string) {
  const headers = { "cache-control": "private, no-store", "cross-origin-resource-policy": "same-origin", "x-content-type-options": "nosniff" };
  const empty = () => new Response(null, { status: 404, headers });
  const accounts = await env.DB.prepare(`SELECT a.provider,a.asset_id,
      CASE WHEN a.provider='instagram' THEN COALESCE(a.user_token,a.token) ELSE a.token END AS credential
    FROM social_accounts a JOIN social_brands b ON a.brand_id=b.id
    JOIN social_members m ON m.customer_id=b.customer_id
    WHERE m.user_id=? AND b.id=? AND a.paused=0 AND a.status IN ('connected','limited')
      AND a.provider IN ('facebook','instagram') AND a.token IS NOT NULL
      AND (a.expires_at IS NULL OR a.expires_at>?)
    ORDER BY a.created_at,a.id LIMIT 2`).bind(user, brandId, Date.now())
    .all<{provider:string; asset_id:string; credential:string}>();
  const budget = { deadline: Date.now()+5000, remaining: 2 };
  for (const account of accounts.results) {
    if (!/^\d+$/.test(account.asset_id)) continue;
    try {
      const token = await decrypt(account.credential, env.TOKEN_ENCRYPTION_KEY);
      const facebook = account.provider === "facebook";
      const data = await graph(token, account.asset_id, {
        fields: facebook ? "picture.width(96).height(96)" : "profile_picture_url",
      }, "GET", budget);
      const picture = (data.picture as {data?:{url?:string;is_silhouette?:boolean}} | undefined)?.data;
      const src = facebook ? picture?.url : data.profile_picture_url;
      if (typeof src !== "string" || picture?.is_silhouette) continue;
      const url = new URL(src);
      if (url.protocol !== "https:" || url.port || url.username || url.password ||
          !/\.(fbcdn\.net|cdninstagram\.com)$/.test(url.hostname)) continue;
      const image = await fetch(url, { redirect:"manual", signal:AbortSignal.timeout(Math.max(1,budget.deadline-Date.now())) });
      const mime = image.headers.get("content-type")?.split(";")[0];
      if (image.status !== 200 || !mime || !["image/jpeg","image/png","image/webp","image/avif"].includes(mime)
          || Number(image.headers.get("content-length")) > 1024*1024) {
        await image.body?.cancel();
        continue;
      }
      return new Response(image.body, {headers:{...headers,"content-type":mime}});
    } catch {
      // An unavailable image is optional. Try the next connected profile.
    }
  }
  return empty();
}
