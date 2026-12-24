"use client";
import DataLoading from "../../DataLoading";
import ProviderIcon from "../../ProviderIcon";
import MetaChannelNav from "./MetaChannelNav";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
type Brand={id:string;name:string;customer_id:string};
type Assignment={state:"available"|"this_brand"|"other_brand"|"other_workspace";brandId?:string;brandName?:string};
type Portfolio={pages:{id:string;name:string}[];complete:boolean};
type Asset={provider:string;assetId:string;name:string;assignment?:Assignment};
type Account={id:string;name:string;provider:string;asset_id:string;status:string;capabilities:{messages:string;comments:string;messageCheck?:string}};
type Setup={canConnect:boolean;canManageConnections:boolean;blockers:string[]};
async function action<T>(name:string,args:Record<string,unknown>):Promise<T>{const r=await fetch("/api/social",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:name,args})});const data=await r.json();if(!r.ok)throw new Error(data.error||"Please try again.");return data;}
export default function MetaWizard({ channel = "meta", initialBrandId = "", initialGrantId = "", initialRecovery = "" }: { channel?: "meta" | "facebook" | "instagram"; initialBrandId?: string; initialGrantId?: string; initialRecovery?: string }){
  const [portfolio,setPortfolio]=useState<Portfolio|null>(null);
  const [missing,setMissing]=useState(0);
  const [brands,setBrands]=useState<Brand[]>([]),[customers,setCustomers]=useState<Array<{id:string;name:string}>>([]),[brandId,setBrandId]=useState(initialBrandId);
  const [setup,setSetup]=useState<Setup|null>(null),[assets,setAssets]=useState<Asset[]>([]),[accounts,setAccounts]=useState<Account[]>([]),[grantId,setGrantId]=useState(initialGrantId);
  const [updatedAssets,setUpdatedAssets]=useState<Set<string>>(new Set()),[grantLoaded,setGrantLoaded]=useState(false);
  const scope=brandId+":"+grantId,scopeRef=useRef(scope);
  useLayoutEffect(()=>{scopeRef.current=scope;return()=>{scopeRef.current="";};},[scope]);
  const [recovery,setRecovery]=useState(initialRecovery),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(""),[message,setMessage]=useState("");
  const run=async(fn:()=>Promise<void>)=>{setBusy(true);setError("");setMessage("");try{await fn();}catch(e){setError(e instanceof Error?e.message:"Please try again.");}finally{setBusy(false);}};
  const loadWorkspaces=useCallback(async()=>{const data=await action<{brands:Brand[];customers:Array<{id:string;name:string}>}>("social_workspace_list",{});setBrands(data.brands);setCustomers(data.customers);return data;},[]);
  useEffect(()=>{let cancelled=false;void action<{brands:Brand[];customers:Array<{id:string;name:string}>}>("social_workspace_list",{}).then(data=>{if(cancelled)return;setBrands(data.brands);setCustomers(data.customers);if(!initialBrandId&&data.brands.length===1)setBrandId(data.brands[0].id);}).catch(e=>{if(!cancelled)setError(e.message);}).finally(()=>{if(!cancelled)setLoading(false);});return()=>{cancelled=true;};},[initialBrandId]);
  const loadBrand=useCallback(async()=>{if(!brandId)return;const selectedScope=brandId+":"+grantId;
    const [state, connected, grant] = await Promise.all([
      fetch(`/api/social/setup?brandId=${encodeURIComponent(brandId)}`,{cache:"no-store"}).then(async r=>{
        if(!r.ok)throw new Error("This brand could not be loaded. Please try again.");
        return await r.json() as Setup;
      }),
      action<{accounts:Account[]}>("social_account_list",{brandId}),
      grantId ? action<{assets:Asset[];diagnostics?:{businessManagementGranted:boolean;directUnresolved:number;pagesWithoutCredentials:number}}>("social_asset_list",{brandId,grantId}) : null
    ]);
    if(scopeRef.current!==selectedScope)return;
    setSetup(state);
    setAccounts(connected.accounts.filter(a=>["facebook","instagram"].includes(a.provider)));
    if(grant){
      setAssets(grant.assets);
      setMissing((grant.diagnostics?.directUnresolved||0)+(grant.diagnostics?.pagesWithoutCredentials||0));
      setGrantLoaded(true);
      if(grant.diagnostics?.businessManagementGranted){
        void action<Portfolio>("social_portfolio_pages",{brandId,grantId})
          .catch(()=>({pages:[],complete:false}))
          .then(data=>{if(scopeRef.current===selectedScope)setPortfolio(data);});
      } else setPortfolio({pages:[],complete:false});
    }
  },[brandId,grantId]);
  const [previousScope,setPreviousScope]=useState(scope);
  if(previousScope!==scope){setPreviousScope(scope);setPortfolio(null);setMissing(0);setUpdatedAssets(new Set());setSetup(null);setGrantLoaded(false);setAccounts([]);setAssets([]);setError("");}
  useEffect(()=>{
    let cancelled=false;
    queueMicrotask(()=>{
      if(!cancelled) void loadBrand().catch(e=>{
        if(!cancelled && scopeRef.current===scope)setError(e.message);
      });
    });
    return ()=>{cancelled=true;};
  },[loadBrand,scope]);
  const extraPages=portfolio?.pages.filter(page=>!assets.some(a=>a.provider==="facebook"&&a.assetId===page.id)) || [];
  function reviewPages(){
    void run(async()=>{
      const result=await action<{authorizationUrl:string}>("social_account_connect",{brandId});
      location.assign(result.authorizationUrl);
    });
  }
  const brand=brands.find(b=>b.id===brandId),step=grantId?3:brand?2:1,restart=`/connect/meta?provider=${channel}${brandId?`&brand=${encodeURIComponent(brandId)}`:""}`;
  return <div className="setup-wizard meta-connect"><header><a className="meta-back" href="/accounts">← Connections</a><div className="meta-provider-marks"><ProviderIcon provider="facebook" size={28}/><ProviderIcon provider="instagram" size={28}/></div><h1>{channel === "facebook" ? "Connect Facebook" : channel === "instagram" ? "Connect Instagram" : "Connect Facebook & Instagram"}</h1><p>Choose a brand and sign in to Meta.</p></header><MetaChannelNav active={channel} brandId={brandId}/>
    <ol className="connection-steps" aria-label="Connection steps">{["Choose brand","Sign in to Meta","Choose accounts"].map((s,i)=><li className={step===i+1?"current":step>i+1?"complete":""} key={s}><span>{i+1}</span>{s}</li>)}</ol>
    <div aria-live="polite">{loading&&<DataLoading label="Loading your brands…"/>}{busy&&<p role="status">Connecting…</p>}{error&&<div className="social-alert error" role="alert">{error} <a href="/accounts">View accounts</a></div>}{message&&<div className="social-alert" role="status">{message}</div>}</div>
    {recovery&&<section className="social-card" role="alert"><h2>{recovery==="cancelled"?"Sign-in was cancelled":"Let’s try signing in again"}</h2><p>Your existing connections are still saved. Finish any security checks in Meta, then try again using the same SenderDeck sign-in.</p><a className="primary" href={restart}>Try again</a></section>}
    <section className="social-card"><label>Brand<select value={brandId} disabled={busy||loading} onChange={e=>{setBrandId(e.target.value);setGrantId("");setRecovery("");setMessage("");history.replaceState(null,"",`?provider=${channel}&brand=${encodeURIComponent(e.target.value)}`);}}><option value="">Choose a brand</option>{customers.map(c=><optgroup key={c.id} label={c.name}>{brands.filter(b=>b.customer_id===c.id).map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</optgroup>)}</select></label><p className="social-muted">These accounts will belong to the selected brand.</p>
    {!loading&&!brands.length&&<form className="social-form" onSubmit={e=>{e.preventDefault();const form=new FormData(e.currentTarget);void run(async()=>{const customer=await action<{customerId:string}>("social_customer_create",{name:form.get("customer")});const created=await action<{brandId:string}>("social_brand_create",{customerId:customer.customerId,name:form.get("brand")});await loadWorkspaces();setBrandId(created.brandId);});}}><p>Create a private workspace to group your accounts.</p><label>Organisation name<input required name="customer" maxLength={100}/></label><label>Brand name<input required name="brand" maxLength={100}/></label><button disabled={busy}>Create workspace</button></form>}
    {brand&&setup&&!grantId&&<div className="meta-signin">{setup.blockers.map(b=><p role="alert" key={b}>{b}</p>)}<button disabled={busy||!setup.canConnect} onClick={()=>void run(async()=>{const result=await action<{authorizationUrl:string}>("social_account_connect",{brandId});location.assign(result.authorizationUrl);})}><ProviderIcon provider="meta"/> Continue with Meta</button><p className="social-muted">Keep existing Pages and permissions selected. For publishing, use <a href={`/accounts?brand=${encodeURIComponent(brandId)}`}>Connections → Manage</a>.</p></div>}</section>
    {grantId&&grantLoaded&&<section className="social-card"><h2>Choose accounts for {brand?.name}</h2><p>{assets.filter(a=>a.provider==="facebook").length} Facebook Pages · {assets.filter(a=>a.provider==="instagram").length} Instagram accounts</p>
      <button disabled={busy} onClick={reviewPages}>Review Page access in Meta</button>
      <p className="social-muted">Choose <strong>Edit settings</strong> and keep existing Pages selected.</p>
      {!portfolio && <p role="status">Checking business Pages…</p>}
      {portfolio && (!portfolio.complete || missing>0) && <p role="status">Some Pages may need access in Meta.</p>}
      {extraPages.map(page=><article className="social-account" key={"portfolio:"+page.id}>
        <span className="provider-label"><ProviderIcon provider="facebook"/><strong>{page.name}</strong></span>
        <span>Access needed</span><button disabled={busy} onClick={reviewPages}>Review in Meta</button>
      </article>)}
      {!assets.length?<p>No accounts ready to connect.</p>:assets.map(asset=>{const saved=accounts.some(a=>a.provider===asset.provider&&a.asset_id===asset.assetId),key=`${asset.provider}:${asset.assetId}`;return <article className="social-account" key={key}><div><span className="provider-label"><ProviderIcon provider={asset.provider}/><strong>{asset.name}</strong></span><p>{asset.provider==="facebook"?"Facebook Page":"Instagram"}</p></div><MetaAssetConnection asset={asset} saved={saved} busy={busy} updated={updatedAssets.has(key)} onSelect={()=>void run(async()=>{await action("social_asset_select",{brandId,grantId,provider:asset.provider,assetId:asset.assetId});setUpdatedAssets(current=>new Set(current).add(key));await loadBrand();setMessage(`${asset.name} ${saved?"updated":"connected"}.`);})}/></article>;})}<div className="meta-finish"><a className="primary" href={"/accounts?brand="+encodeURIComponent(brandId)}>Done — view connections</a><a href={restart}>Sign in to Meta again</a></div></section>}
    {accounts.length>0&&<section className="social-card"><h2>Connected to this brand</h2>{accounts.map(account=><article className="social-account" key={account.id}><div><span className="provider-label"><ProviderIcon provider={account.provider}/><strong>{account.name}</strong></span><p>{account.provider==="facebook"?"Facebook Page":"Instagram"}</p><p className="social-muted">{connectionSummary(account)}</p></div><a href={`/conversations?brand=${encodeURIComponent(brandId)}`}>Open workspace →</a></article>)}<p className="social-muted">Connecting an account does not enable automatic replies.</p></section>}
    <p className="social-muted"><a href="/privacy">Privacy and stored data</a></p>
  </div>;
}
export function connectionSummary(account:Account){if(["revoked","expired","pending_authorization"].includes(account.status))return "Sign in to Meta again to restore access.";if(account.capabilities.comments==="available" && account.capabilities.messageCheck==="no_sample")return "Comments available. No messages to verify.";
  if(account.capabilities.comments==="available" && account.capabilities.messageCheck==="denied")return "Meta denied message access. Comments available.";
  const available=[account.capabilities.messages==="available"&&"Messages",account.capabilities.comments==="available"&&"comments"].filter(Boolean);return available.length?`${available.join(" and ")} available${available.length<2?"; some access is limited":""}.`:"Connected with limited access. Your workspace shows what is available.";}
export function MetaAssetButton({name,saved,busy,updated,onSelect}:{name:string;saved:boolean;busy:boolean;updated:boolean;onSelect:()=>void}){return <button disabled={busy||updated} aria-label={`${updated?"Updated":saved?"Update connection for":"Connect"} ${name}`} onClick={onSelect}>{updated?"Updated":saved?"Update connection":"Connect this account"}</button>;}
export function MetaAssetConnection({asset,saved,busy,updated,onSelect}:{asset:Asset;saved:boolean;busy:boolean;updated:boolean;onSelect:()=>void}){
  if(asset.assignment?.state==="other_brand")return <div><p>Already connected to {asset.assignment.brandName}.</p><a href={`/conversations?brand=${encodeURIComponent(asset.assignment.brandId!)}`}>Open existing workspace →</a></div>;
  if(asset.assignment?.state==="other_workspace")return <div><strong>Connected in another workspace</strong><p className="social-muted">Use the sign-in that connected this account.</p><a href="/signin/switch">Switch SenderDeck sign-in →</a></div>;
  return <MetaAssetButton name={asset.name} saved={saved||asset.assignment?.state==="this_brand"} busy={busy} updated={updated} onSelect={onSelect}/>;
}
