"use client";
import {useEffect,useState} from "react";
import {socialRequest} from "./inbox/inbox-data";

type Destination={accountId:string;blockers:string[];state:string};
type Access={channels:{channel:string;accounts:Destination[]}[]};
type Inspection={target:{accountId:string};requiredConfirmation:string;requiredPermissions:string[]};
type Props={brandId:string;accountId:string;provider:string;paused:boolean;
  run:(task:()=>Promise<void>)=>Promise<void>;saved:(message:string)=>void};

export default function PublishingAccess({brandId,accountId,provider,paused,run,saved}:Props){
  const [rows,setRows]=useState<Destination[]>([]);
  const [review,setReview]=useState<Inspection>();
  const [error,setError]=useState("");
  const [confirm,setConfirm]=useState<"off"|"connect"|null>(null);
  const [retry,setRetry]=useState(0);
  const params=new URLSearchParams(location.search);
  const returning=params.get("manage")===accountId && params.get("brand")===brandId;
  const grantId=returning?params.get("metaGrant"):null;
  const channel=provider+"_feed";
  useEffect(()=>{
    const controller=new AbortController();
    const {signal}=controller;
    void (async()=>{
      if(grantId){
        const result=await socialRequest<Inspection>("social_publish_meta_inspect",{brandId,grantId},signal);
        if(result.target.accountId!==accountId)throw new Error("This approval belongs to another account.");
        if(!signal.aborted)setReview(result);
        return;
      }
      const result=await socialRequest<Access>("social_publish_capabilities",{brandId},signal);
      const matches=result.channels.flatMap(c=>c.accounts.filter(a=>a.accountId===accountId));
      if(!matches.length)throw new Error("Publishing unavailable.");
      if(!signal.aborted)setRows(matches);
    })().catch(e=>{if(!signal.aborted)setError(e.message);});
    return ()=>controller.abort();
  },[brandId,accountId,grantId,retry]);

  function request<T>(action:string,args:Record<string,unknown>){
    return socialRequest<T>(action,{brandId,...args},new AbortController().signal);
  }
  function toggle(enabled:boolean){
    void run(async()=>{
      try { await request("social_publish_access",{accountId,enabled}); }
      catch(e){ if(enabled)setConfirm("connect"); throw e; }
      saved(enabled?"Publishing enabled.":"Publishing off. Inbox unchanged.");
    });
  }
  if(error)return <><small role="alert">{error}</small><button onClick={()=>{setError("");setRetry(n=>n+1);}}>Retry publishing check</button></>;
  if(review && grantId)return <>
    <strong>Publishing access</strong>
    <details><summary>Permissions</summary>{review.requiredPermissions.join(", ")}</details>
    <button className="main-action" disabled={paused} onClick={()=>void run(async()=>{
      await request("social_publish_meta_complete",{grantId,confirmed:true,confirmation:review.requiredConfirmation,enablePublishing:true});
      saved("Publishing enabled.");
    })}>Save publishing access</button>
  </>;
  const blockers=rows.flatMap(r=>r.blockers);
  const off=blockers.includes("publishing_off");
  const missing=blockers.some(b=>b.startsWith("missing_scope:")||["connected_publishing_grant_required","publishing_grant_expired"].includes(b));
  const checked=!!rows.length&&!missing&&!off;
  const ready=rows.every(r=>r.state==="ready");
  const linkedin=provider==="linkedin";
  const hint=!rows.length?"Checking…":paused?"Paused":missing?"Authorisation needed":blockers.includes("hosting_publishing_disabled")?"Site disabled":off?"Off":ready?"Ready":blockers.includes("publishing_validation_failed")?"Check failed":"On";
  return <>
    <label className="publish-toggle"><input type="checkbox" checked={confirm?confirm==="connect":checked} disabled={!rows.length||paused}
      onChange={()=>{if(confirm)setConfirm(null);else if(checked)setConfirm("off");else if(missing)setConfirm("connect");else toggle(true);}}/>
      Publishing access <small>{confirm?"Confirm below":hint}</small>
    </label>
    {returning&&params.has("connection")&&<small>Authorisation cancelled. No changes saved.</small>}
    {confirm==="off"&&<button onClick={()=>toggle(false)}>Turn off publishing only</button>}
    {confirm==="connect"&&!linkedin&&<button className="main-action" onClick={()=>void run(async()=>{
      const result=await request<{authorizationUrl:string}>("social_publish_meta_start",{accountId,channel,confirmed:true});
      location.assign(result.authorizationUrl);
    })}>Continue with Meta</button>}
    {confirm==="connect"&&linkedin&&<a href={`/publishing?brand=${encodeURIComponent(brandId)}#linkedin`}>Connect LinkedIn</a>}
    {!confirm&&checked&&!paused&&!ready&&<>
      <button onClick={()=>void run(async()=>{
        try{
          await Promise.all((linkedin?[channel]:[channel,provider+"_story"]).map(ch=>request("social_publish_validate",{accountId,channel:ch})));
          setRetry(n=>n+1);
        }catch(e){setRetry(n=>n+1);throw e;}
      })}>Check publishing</button>
      <details><summary>Details</summary>
        <small>{[...new Set(blockers)].join(", ").replaceAll("_"," ")}</small>
        <button onClick={()=>setConfirm("connect")}>Reauthorise publishing</button>
      </details>
    </>}
  </>;
}
