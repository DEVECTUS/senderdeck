import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ConnectionCatalog from "../app/ConnectionCatalog";
import { tiktokAuthUrl } from "../worker/social/tiktok";
import type { Env } from "../worker/env";

test("Only offer TikTok sign-in when configured and preserve the brand", () => {
  const render = (tiktokConfigured?: boolean) => renderToStaticMarkup(createElement(ConnectionCatalog, {
    tiktokConfigured, counts: { tiktok: 0 }, brandId: "brand1"
  }));
  for (const ready of [false, true]) {
    assert.match(render(ready), /<img [^>]*src="\/providers\/tiktok.svg"/);
  }
  assert.doesNotMatch(render(), /href="\/connect\/tiktok/);
  assert.doesNotMatch(render(false), /aria-label="Connect TikTok"/);
  assert.match(render(false), /href="\/connect\/tiktok\?brand=brand1">View setup instructions/);
  assert.match(render(true), /aria-label="Connect TikTok"/);
  assert.match(render(false), /Sign-in unavailable/);
  assert.match(render(false), /SenderDeck administrator/);
  assert.match(render(true), /href="\/connect\/tiktok\?brand=brand1"/);
});

test("TikTok readiness requires app credentials and a usable authorisation URL", () => {
  const id = "7123456789012345678";
  const link = "https://www.tiktok.com/v2/auth/authorize?client_key="+id+"&scope=video.list,video.insights,user.info.basic,user.info.username,user.info.stats,user.info.profile,user.account.type,comment.list&response_type=code&redirect_uri=https%3A%2F%2Fsenderdeck.devectus.com.au%2Foauth%2Fsocial%2Ftiktok%2Fcallback";
  const env = { TIKTOK_APP_ID:id, TIKTOK_APP_SECRET:"secret", TIKTOK_ACCOUNT_AUTH_URL:link } as Env;
  const consent = tiktokAuthUrl(env)!;
  assert.equal(consent.searchParams.get("client_key"),id);
  assert.equal(consent.searchParams.get("scope"),"user.info.basic,user.info.username,video.list,comment.list");
  assert.equal(tiktokAuthUrl({...env,TIKTOK_APP_ID:id+"0"}),null);
  assert.equal(tiktokAuthUrl({...env,TIKTOK_APP_SECRET:""}),null);
  for (const url of ["invalid",link.replace("www.tiktok.com","example.org"),link.replace("https:","http:"),link.replace("callback","wrong"),link.replace("comment.list","video.publish")]) {
    assert.equal(tiktokAuthUrl({...env,TIKTOK_ACCOUNT_AUTH_URL:url}),null);
  }
});

