"use client";
import { useEffect,useState } from "react";
import {socialRequest,type InboxBrand} from "../../inbox/inbox-data";

export default function BrandPicker({initialBrand}:{initialBrand:string}) {
  const [brands,setBrands]=useState<InboxBrand[]>([]);
  const [brand,setBrand]=useState(initialBrand);
  const [configured,setConfigured]=useState<boolean|null>(null);
  const [error,setError]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    socialRequest<{brands:InboxBrand[];tiktokConfigured:boolean}>("social_workspace_list",{},controller.signal).then(result=>{
      const managed=result.brands.filter(b=>["owner","admin"].includes(b.role));
      setBrands(managed);
      setConfigured(result.tiktokConfigured);
      if(!managed.length)setError("A brand owner or admin can connect TikTok.");
    }).catch(()=>{if(!controller.signal.aborted)setError("Could not load brands.");});
    return ()=>controller.abort();
  },[]);
  if(configured===false)return <p role="status">Setup required · <a href="https://business-api.tiktok.com/portal/docs?id=1740304387032066">TikTok Accounts API access</a></p>;
  return <form action="/oauth/social/tiktok/start"><label>Brand<select required name="brand" value={brand} onChange={e=>setBrand(e.target.value)}><option value="">Choose a brand</option>{brands.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>{error&&<p role="alert">{error}</p>}<button disabled={!brands.some(b=>b.id===brand)}>Continue with TikTok</button></form>;
}
