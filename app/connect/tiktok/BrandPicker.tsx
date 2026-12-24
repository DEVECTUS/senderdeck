"use client";
import { useEffect,useState } from "react";
import {socialRequest,type InboxBrand} from "../../inbox/inbox-data";
import TikTokVideo from "./TikTokVideo";

export default function BrandPicker({initialBrand}:{initialBrand:string}) {
  const [brands,setBrands]=useState<InboxBrand[]>([]);
  const [brand,setBrand]=useState(initialBrand);
  const [configured,setConfigured]=useState<boolean|null>(null);
  const [publishing,setPublishing]=useState(false);
  const [error,setError]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    socialRequest<{brands:InboxBrand[];tiktokConfigured:boolean;tiktokPublishing?:boolean}>("social_workspace_list",{},controller.signal).then(result=>{
      const managed=result.brands.filter(b=>["owner","admin"].includes(b.role));
      setBrands(managed);
      setConfigured(result.tiktokConfigured);
      setPublishing(result.tiktokPublishing===true);
      if(!managed.length)setError("A brand owner or admin can connect TikTok.");
    }).catch(()=>{if(!controller.signal.aborted)setError("Could not load brands.");});
    return ()=>controller.abort();
  },[]);
  if (configured === false) return <div role="status">
    <h2>TikTok sign-in is unavailable</h2>
    <p>A SenderDeck administrator needs to enable TikTok for Business. You don’t need to change your TikTok account.</p>
    <details><summary>Administrator setup</summary>
      <p>Check My Apps in TikTok for Business. For new access, complete the application in the <a href="https://business-api.tiktok.com/portal/docs?id=1737565048641538">Accounts API guide</a> before requesting profile, video and comment access.</p>
      <p>Register this redirect URL in the TikTok app</p>
      <code style={{overflowWrap:"anywhere"}}>https://senderdeck.devectus.com.au/oauth/social/tiktok/callback</code>
      <p>Save the app ID, app secret and TikTok account holder authorisation URL from My Apps in SenderDeck’s hosting settings, then reload this page.</p>
    </details>
  </div>;
  if (error) return <p role="alert">{error}</p>;
  if (!configured) return <p role="status">Checking TikTok availability…</p>;
  const selected=brands.find(b=>b.id===brand);
  return <>
    <form action="/oauth/social/tiktok/start">
      <p>Read comments on your videos. {publishing?"Video publishing is optional.":"Posting and replies are unavailable."}</p>
      <label>Brand<select required name="brand" value={brand} onChange={e=>setBrand(e.target.value)}><option value="">Choose a brand</option>{brands.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
      {publishing && <label><input key={brand} type="checkbox" name="publish" value="1"/> Allow video publishing for this connection</label>}
      <button disabled={!selected}>Continue with TikTok</button>
    </form>
    {publishing && selected && <TikTokVideo key={brand} brandId={brand}/>}
  </>;
}
