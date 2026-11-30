"use client";
import { useEffect, useState } from "react";
import DataLoading from "../../DataLoading";
import ProviderIcon from "../../ProviderIcon";
import { socialRequest } from "../../inbox/inbox-data";
type Brand={id:string;name:string;role:string};
const connectionErrors:Record<string,string>={
  cancelled:"Google authorisation was cancelled. Try again.",
  browser_required:"Restart in this browser and allow cookies.",
  expired:"This connection attempt expired. Try again.",
  permission_required:"Allow read-only YouTube access in Google, then try again.",
  no_channel:"Choose the Google account or Brand Account that owns your YouTube channel.",
  signin_required:"Sign in to SenderDeck, then try again.",
  api_disabled:"YouTube Data API v3 is disabled in the app’s Google Cloud project. The app owner must enable it.",
  oauth_configuration:"Google rejected the app credentials. The app owner must check the OAuth configuration.",
  token_failed:"Google could not complete authorisation. Start again.",
  quota:"YouTube’s request limit was reached. Try again later.",
  channel_access_denied:"YouTube denied channel access. Check the account’s channel permissions.",
  failed:"YouTube could not connect. The failure has been logged for investigation.",
};
export default function YouTubeConnection({initialBrand,grantId,connection}:{initialBrand:string;grantId:string;connection:string}) {
  const [brands,setBrands]=useState<Brand[]>([]),[brandId,setBrandId]=useState(initialBrand),[channels,setChannels]=useState<{id:string;name:string}[]>([]),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(connection?(connectionErrors[connection]||connectionErrors.failed):"");
  useEffect(()=>{
    const controller=new AbortController();
    void socialRequest<{brands:Brand[]}>("social_workspace_list",{},controller.signal).then(async result=>{
      if(controller.signal.aborted)return;
      setBrands(result.brands.filter(b=>["owner","admin"].includes(b.role)));
      if(grantId&&initialBrand){const assets=await socialRequest<{channels:{id:string;name:string}[]}>("social_youtube_assets",{brandId:initialBrand,grantId},controller.signal);if(!controller.signal.aborted)setChannels(assets.channels);}
    }).catch(e=>{if(!controller.signal.aborted)setError(e.message);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return()=>controller.abort();
  },[grantId,initialBrand]);
  async function select(channelId:string){setBusy(true);setError("");try{await socialRequest("social_youtube_select",{brandId,grantId,channelId},new AbortController().signal);location.assign("/inbox");}catch(e){setError(e instanceof Error?e.message:"Channel could not be connected.");setBusy(false);}}
  return <section className="youtube-connect"><a href="/inbox">← Social inbox</a><header><ProviderIcon provider="youtube" size={38}/><h1>Connect YouTube</h1><p>Published comments and replies · Read-only</p></header>{loading&&<DataLoading label="Loading your brands…"/>}{error&&<p className="inbox-error" role="alert">{error}</p>}
    <label>Brand<select value={brandId} disabled={loading||busy||!!grantId} onChange={e=>setBrandId(e.target.value)}><option value="">Choose a brand</option>{brands.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
    {!loading&&!brands.length&&<p>An owner or admin must create a brand or grant you access before connecting a channel. <a href="/conversations">Open brand workspaces</a></p>}
    {grantId?<div className="youtube-channel-choices"><h2>Choose the authorised channel</h2>{channels.map(c=><article key={c.id}><div><strong>{c.name}</strong><small>{c.id}</small></div><button disabled={busy} onClick={()=>void select(c.id)}>Connect this channel</button></article>)}{!loading&&!channels.length&&<a href={`/connect/youtube?brand=${encodeURIComponent(brandId)}`}>Restart Google authorisation</a>}</div>:<a className={`primary${!brandId||loading?" disabled-link":""}`} aria-disabled={!brandId||loading} href={brandId&&!loading?`/oauth/social/youtube/start?brand=${encodeURIComponent(brandId)}`:undefined}>Continue with Google</a>}
    <details><summary>Details</summary><p>Read-only access, separate from Gmail. Sending, moderation, direct messages, held comments, spam, community posts and live chat are unavailable.</p><p>The application owner must enable YouTube Data API v3 and configure the read-only scope in Google Cloud. Google consent and any test-user or verification requirements still apply.</p></details>
  </section>;
}
