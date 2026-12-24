"use client";
import { selectWorkspaceBrand } from "../BrandNavigation";
import {useEffect,useState} from "react";
import {createPublishingWorkspaceRequests} from "./workspace-requests";

import ProviderIcon from "../ProviderIcon";
import DataLoading from "../DataLoading";
type Brand={id:string;name:string;role:string};

type Delivery={channel:string;state:string;error:string|null;receipt:{disclosureGraphCode?:number;nativeAiDisclosure?:string;providerId:string|null;url:string|null;verification:string;expiryState:string}|null};
type Item={itemId:string;contentKey:string;title?:string;topicDate:string;digest:string;disposition:string;manifest:{title:string;slot?:number;targets?:Array<{channel:string;video?:boolean;isAiGenerated?:boolean;accountId?:string;assetId?:string}>};deliveries:Delivery[]};
async function api<T>(action:string,args:Record<string,unknown>={}):Promise<T>{const response=await fetch("/api/social",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action,args})});const body=await response.json();if(!response.ok)throw new Error(body.error||"Request failed.");return body;}
const label=(value:string)=>value.replaceAll("_"," ");
const destinations=["instagram_feed","facebook_feed","linkedin_feed","instagram_story","facebook_story"];
const channelLabel=(value:string)=>({instagram_feed:"Instagram feed",facebook_feed:"Facebook feed",linkedin_feed:"LinkedIn feed",instagram_story:"Instagram Story",facebook_story:"Facebook Story"}[value]||label(value));
const delivered=(state:string)=>["published","external_published"].includes(state);
type IconName="open"|"info"|"check"|"publish"|"reconcile";
function Icon({name}:{name:IconName}){
 const paths:Record<IconName,string>={open:"M14 3h7v7M21 3l-11 11M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5",info:"M12 11v6M12 7h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0",check:"M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11",publish:"M22 2L9 15M22 2l-7 20-6-7-7-6 20-7",reconcile:"M20 7v5h-5M4 17v-5h5M6 7a7 7 0 0 1 12-2l2 2M4 17l2 2a7 7 0 0 0 12-2"};
 return <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]}/></svg>;
}
function IconButton({name,title,disabled,onClick,pressed}:{name:IconName;title:string;disabled?:boolean;onClick:()=>void;pressed?:boolean}){return <button type="button" className="publishing-icon" title={title} aria-label={title} aria-expanded={pressed} disabled={disabled} onClick={onClick}><Icon name={name}/></button>;}
function Status({state}:{state:string}){const text=delivered(state)?"Published":state==="unknown"?"Needs review":label(state);return <span className={`publishing-status ${delivered(state)?"is-published":["unknown","blocked","failed","needs_check"].includes(state)?"is-attention":""}`} title={label(state)}>{text}</span>;}
export default function Publishing(){
 const [brands,setBrands]=useState<Brand[]>([]),[brandId,setBrandId]=useState(""),[items,setItems]=useState<Item[]>([]),[enabled,setEnabled]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");

 const [grant,setGrant]=useState(""),[companies,setCompanies]=useState<Array<{assetId:string;role:string}>>([]),[company,setCompany]=useState("");
 const [workspaceLoading,setWorkspaceLoading]=useState(true),[dataState,setDataState]=useState<"idle"|"loading"|"ready"|"error">("idle"),[loadedBrandId,setLoadedBrandId]=useState(""),[refreshIndex,setRefreshIndex]=useState(0);
 const [tiktokPublishing,setTiktokPublishing]=useState(false);
 useEffect(()=>{let active=true;void api<{brands:Brand[];tiktokPublishing?:boolean}>("social_workspace_list").then(data=>{if(active){setTiktokPublishing(data.tiktokPublishing===true);setBrands(data.brands);const query=new URLSearchParams(location.search);setBrandId(query.get("brand")||"");setGrant(query.get("linkedinGrant")||"");if(query.has("connection"))setError("Provider connection was cancelled, expired or failed. Existing grants are preserved; review setup before restarting.");}}).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setWorkspaceLoading(false);});return()=>{active=false;};},[]);
 const [requests]=useState(()=>createPublishingWorkspaceRequests(async (selectedBrand:string)=>{
  return api<{enabled:boolean;items:Item[]}>("social_publish_list",{brandId:selectedBrand});

 }));
 useEffect(()=>{
  requests.select(brandId);
  if(brandId)void requests.refresh(brandId).then(outcome=>{
   if(!outcome)return;
   if(outcome.snapshot){setEnabled(outcome.snapshot.enabled);setItems(outcome.snapshot.items);setLoadedBrandId(brandId);setDataState("ready");}
   else{setError(outcome.refreshError instanceof Error?outcome.refreshError.message:"Unable to refresh publishing activity.");setDataState("error");}
  });
  return()=>requests.select("");
 },[brandId,refreshIndex,requests]);
 async function run(action:string,args:Record<string,unknown>={}){
  setBusy(true);setError("");setMessage("");
  const outcome=await requests.run(brandId,()=>api<Record<string,unknown>>(action,{brandId,...args}));
  if(!outcome)return;
  setBusy(false);
  const result=outcome.result;
  if(typeof result?.authorizationUrl==="string"){location.assign(result.authorizationUrl);return;}
  if(result){


   if(Array.isArray(result.organizations))setCompanies(result.organizations as typeof companies);
   setMessage(action==="social_publish_disclosure_record"?"Native check recorded until "+new Date(Number(result.expiresAt)).toLocaleTimeString("en-AU")+". Story checks still apply.":action==="social_publish_preflight"?result.clear?"Duplicate check completed. No content found for this date.":"Content exists for this date. Inspect its native receipt before continuing.":"Request completed. Check each destination result below.");
  }
  if(outcome.snapshot){setEnabled(outcome.snapshot.enabled);setItems(outcome.snapshot.items);setLoadedBrandId(brandId);setDataState("ready");}
  else{setDataState("error");}
  const errors=[outcome.actionError,outcome.refreshError].filter(Boolean).map(error=>error instanceof Error?error.message:"Request failed.");
  if(errors.length)setError(errors.join(" "));
 }
 const [selected,setSelected]=useState<{itemId:string;channel:string}|null>(null);
 const [filter,setFilter]=useState("all");
 const admin=["owner","admin"].includes(brands.find(b=>b.id===brandId)?.role||"");
 const complete=(item:Item)=>item.deliveries.length>0&&item.deliveries.every(d=>delivered(d.state));
 const visibleItems=items.filter(item=>filter==="all"||(filter==="published"?complete(item):!complete(item)));
 const publishedCount=items.filter(complete).length;

 const activityReady=!!brandId&&dataState==="ready"&&loadedBrandId===brandId;
 return <section className="publishing-workspace" aria-busy={workspaceLoading||busy||!!brandId&&!activityReady&&dataState!=="error"}>
  <div className="publishing-toolbar">
   <label>Brand<select value={brandId} disabled={busy||workspaceLoading} onChange={e=>{setDataState("loading");setLoadedBrandId("");setItems([]);setCompanies([]);setCompany("");setError("");setMessage("");selectWorkspaceBrand(e.target.value);setBrandId(e.target.value);setGrant("");setSelected(null);setFilter("all");}}><option value="">{workspaceLoading?"Loading brands…":"Choose a brand"}</option>{brands.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
   <a href={"/connect/youtube"+(brandId?"?brand="+encodeURIComponent(brandId):"")}>YouTube videos</a>
   {tiktokPublishing && <a href={"/connect/tiktok"+(brandId?"?brand="+encodeURIComponent(brandId):"")}>TikTok videos</a>}
   {activityReady&&<span className={`publishing-host-status ${enabled?"is-enabled":""}`}><span/>{enabled?"Publishing enabled":"Publishing disabled"}</span>}
  </div>
  {error&&<p className="social-alert error" role="alert">{error}</p>}
  {message&&<p className="social-alert" role="status">{message}</p>}
  {workspaceLoading&&<DataLoading label="Loading brands…"/>}
  {!workspaceLoading&&brandId&&!activityReady&&dataState!=="error"&&<DataLoading label="Loading publishing activity…"/>}
  {busy&&<DataLoading label="Processing request…" compact/>}
  {brandId&&dataState==="error"&&<button type="button" onClick={()=>{setError("");setDataState("loading");setRefreshIndex(value=>value+1);}}>Retry loading activity</button>}
  {activityReady&&<>
   <div className="publishing-section-head"><div><h2>Publishing activity</h2><p>{items.length} records · {publishedCount} fully published</p></div><label className="publishing-filter">Show<select aria-label="Show publishing activity" value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All activity</option><option value="published">Published</option><option value="attention">Not fully published</option></select></label></div>
   <p className="publishing-scroll-hint">Scroll across to see all five destinations.</p>
   <div className="publishing-table-wrap" role="region" aria-label="Scrollable publishing receipts" tabIndex={0}><table className="publishing-table" aria-label="Publishing activity by destination">
    <thead><tr><th scope="col">Date</th><th scope="col">Content</th>{destinations.map(ch=><th scope="col" key={ch}><span className="publishing-channel"><ProviderIcon provider={ch.split("_")[0]} size={16}/>{channelLabel(ch)}</span></th>)}</tr></thead>
    <tbody>{!visibleItems.length?<tr><td colSpan={7} className="publishing-empty">{items.length?"No activity matches this filter.":"No publishing activity recorded."}</td></tr>:visibleItems.map(item=>{
     const detail=selected?.itemId===item.itemId?item.deliveries.find(d=>d.channel===selected.channel):null;
     const finished=complete(item);
     return <DeliveryRows admin={admin} key={item.itemId} item={item} detail={detail} finished={finished} busy={busy} enabled={enabled} run={run} selected={selected} setSelected={setSelected}/>;
    })}</tbody>
   </table></div>
   <p className="publishing-note">Planning and scheduling stay in your calling workflow. SenderDeck passes through authorised publishing actions and records each destination’s result.</p>



    {admin&&<details id="linkedin" open={!!grant} className="publishing-connection-detail publishing-linkedin"><summary>LinkedIn company connection</summary><p>Connecting requests new provider permission and requires separate owner authority.</p><button disabled={busy} onClick={()=>void run("social_publish_linkedin_start",{confirmed:true})}>Authorize LinkedIn company connection</button>{grant&&<><button disabled={busy} onClick={()=>void run("social_publish_linkedin_organizations",{grantId:grant})}>Load authorized companies</button><select aria-label="Exact LinkedIn company" value={company} onChange={e=>setCompany(e.target.value)}><option value="">Choose exact company</option>{companies.map(c=><option key={c.assetId} value={c.assetId}>{c.assetId} · {c.role}</option>)}</select><button disabled={busy||!company} onClick={()=>void run("social_publish_linkedin_select",{grantId:grant,assetId:company,confirmed:true})}>Connect selected company to this brand</button></>}</details>}


   {admin&&grant&&<p className="publishing-note">LinkedIn consent returned. Open LinkedIn company connection to choose the exact company.</p>}
  </>}
 </section>;
}

function DeliveryRows({admin,item,detail,finished,busy,enabled,run,selected,setSelected}:{admin:boolean;item:Item;detail:Delivery|null|undefined;finished:boolean;busy:boolean;enabled:boolean;run:(action:string,args:Record<string,unknown>)=>Promise<void>;selected:{itemId:string;channel:string}|null;setSelected:(value:{itemId:string;channel:string}|null)=>void}){
 const dateLabel=new Intl.DateTimeFormat("en-AU",{day:"2-digit",month:"short",year:"numeric",timeZone:"UTC"}).format(new Date(`${item.topicDate}T00:00:00Z`));
 return <>
  <tr>
   <td className="publishing-date"><time dateTime={item.topicDate}>{dateLabel}</time></td>
   <th scope="row" className="publishing-topic"><strong>{item.manifest.title}</strong><small>{finished?`${item.deliveries.length} of ${item.deliveries.length} published`:label(item.disposition)}</small></th>
   {destinations.map(ch=>{const d=item.deliveries.find(d=>d.channel===ch);if(!d)return <td key={ch}><span className="publishing-missing" title="No destination prepared">—</span></td>;const published=delivered(d.state);
   const video=item.manifest.targets?.find(t=>t.channel===ch)?.video;
   const format=video?(ch.endsWith("_story")?"Video Story":"Reel"):null;
   const context=`${channelLabel(ch)} · ${item.manifest.title}`;return <td key={ch}><div className="publishing-destination"><Status state={d.state}/>{format&&<small>{format}</small>}{d.error==="ai_disclosure_unverified"&&<small>AI label unverified</small>}{d.error==="ai_disclosure_not_set"&&<small>AI label missing</small>}<div className="publishing-actions">
    {d.receipt?.url&&<a className="publishing-icon" href={d.receipt.url} target="_blank" rel="noreferrer" title={`Open receipt: ${context}`} aria-label={`Open receipt: ${context}`}><Icon name="open"/></a>}
    <IconButton name="info" title={`Delivery details: ${context}`} pressed={selected?.itemId===item.itemId&&selected.channel===ch} onClick={()=>setSelected(selected?.itemId===item.itemId&&selected.channel===ch?null:{itemId:item.itemId,channel:ch})}/>
    {!published&&<><IconButton name="check" title={`Check duplicates: ${context}`} disabled={busy||["unknown","publishing"].includes(d.state)} onClick={()=>void run("social_publish_preflight",{itemId:item.itemId,channel:ch})}/>{d.state==="unknown"?<IconButton name="reconcile" title={`Reconcile receipt: ${context}`} disabled={busy} onClick={()=>void run("social_publish_reconcile",{itemId:item.itemId,channel:ch})}/>:<IconButton name="publish" title={`Publish approved destination: ${context}`} disabled={busy||!enabled||d.state==="publishing"||item.disposition!=="approved"} onClick={()=>void run("social_publish_release",{itemId:item.itemId,channel:ch,digest:item.digest})}/>}</>}
   </div></div></td>;})}
  </tr>
  {detail&&<tr className="publishing-detail-row"><td colSpan={7}><div className="publishing-receipt-detail"><div><strong>{channelLabel(detail.channel)} · {item.manifest.title}</strong><p>{label(detail.state)}{detail.error?` · ${label(detail.error)}`:""}</p></div><dl><div><dt>Content reference</dt><dd>{item.contentKey}</dd></div><div><dt>Provider ID</dt><dd>{detail.receipt?.providerId||"Not recorded"}</dd></div><div><dt>Verification</dt><dd>{detail.receipt?label(detail.receipt.verification):"No receipt yet"}</dd></div>{detail.receipt&&detail.receipt.expiryState!=="not_applicable"&&<div><dt>Story expiry state</dt><dd>{label(detail.receipt.expiryState)} (recorded)</dd></div>}</dl><button type="button" className="publishing-close" onClick={()=>setSelected(null)}>Close details</button></div>
    {admin&&detail.channel==="facebook_feed"&&detail.state==="published"&&detail.receipt?.disclosureGraphCode===100&&detail.receipt.nativeAiDisclosure==="unverified"&&
      <NativeLabel key={item.digest+detail.receipt.providerId} item={item} reelId={detail.receipt.providerId} busy={busy} run={run}/>}
  </td></tr>}
 </>;
}

function NativeLabel({item,reelId,busy,run}:{item:Item;reelId:string|null;busy:boolean;run:(action:string,args:Record<string,unknown>)=>Promise<void>}){
 const [opened,setOpened]=useState(0);
 const reel=item.manifest.targets?.find(t=>t.channel==="facebook_feed");
 const story=item.manifest.targets?.find(t=>t.channel==="facebook_story");
 const delivery=item.deliveries.find(d=>d.channel==="facebook_story");
 if(!reelId||!/^\d+$/.test(reelId)||!reel?.accountId||!reel.isAiGenerated||!story?.isAiGenerated||story.accountId!==reel.accountId||
    story.assetId!==reel.assetId||!delivery||!["pending","prepared","blocked","failed"].includes(delivery.state)||item.disposition!=="approved")return null;
 const reelUrl="https://www.facebook.com/reel/"+reelId;
 return <div className="publishing-connection-detail native-label-review">
   <a href={reelUrl} target="_blank" rel="noopener noreferrer" onClick={()=>setOpened(Date.now())}>Verify AI label on Facebook ↗</a>
   {opened>0&&<form key={opened} onSubmit={event=>{
     event.preventDefault();
     const labelText=String(new FormData(event.currentTarget).get("labelText")).trim().replace(/\.$/,"");
     void run("social_publish_disclosure_record",{itemId:item.itemId,digest:item.digest,accountId:reel.accountId,assetId:reel.assetId,
       providerId:reelId,reelUrl,observedAt:opened,labelText,confirmed:true});
     setOpened(0);
   }}>
    <p>Page {reel.assetId} · Reel {reelId} · Account {reel.accountId}</p>
    <label>First sentence from Facebook’s AI content dialog <input required name="labelText" autoComplete="off" maxLength={300}/></label>
    <label><input type="checkbox" required/> I just verified this Page added the label to this Reel.</label>
    <button type="submit" disabled={busy}>Record verification</button>
   </form>}
 </div>;
}
