"use client";
import { selectWorkspaceBrand } from "../BrandNavigation";
import { useEffect, useRef, useState } from "react";
import DataLoading from "../DataLoading";
import FeedCheck from "./FeedCheck";
import ProviderIcon from "../ProviderIcon";
import { channelNames } from "../ConnectionTable";
import { accountLabel, createFeedReader, discoverInbox, scopedFeeds, recentMessages, filterThreads, mergeThreads, readFeeds, socialRequest, type Feed, type History, type InboxDiscovery, type InboxPage, type InboxThread } from "./inbox-data";
const readable=(value:string)=>value.replaceAll("_"," ");
const threadKey=(thread:InboxThread)=>`${thread.account.id}:${thread.kind}:${thread.id}`;
const time=(at?:number|null)=>at ? new Intl.DateTimeFormat("en-AU",{dateStyle:"medium",timeStyle:"short"}).format(at) : "Date unavailable";
export default function Inbox({initialBrand=""}:{initialBrand?:string}) {
  const [workspace,setWorkspace]=useState<InboxDiscovery>({brands:[],accounts:[],errors:[]});
  const [feeds,setFeeds]=useState<Feed[]>([]),[threads,setThreads]=useState<InboxThread[]>([]),[loading,setLoading]=useState(true),[refresh,setRefresh]=useState(0),[error,setError]=useState("");
  const [brand,setBrand]=useState(initialBrand),[account,setAccount]=useState(""),[channel,setChannel]=useState(""),[kind,setKind]=useState(""),[query,setQuery]=useState("");
  const [selected,setSelected]=useState<InboxThread|null>(null),[history,setHistory]=useState<History|null>(null),[reading,setReading]=useState(false),[readError,setReadError]=useState(""),[paging,setPaging]=useState("");
  const detailRequest=useRef<AbortController|null>(null),pageRequest=useRef<AbortController|null>(null);
  const cache=useRef(new Map<string,{at:number;page:InboxPage}>());
  useEffect(()=>{
    const controller=new AbortController();
    const {signal}=controller;
    const seen=new Set<string>(),checks:Promise<void>[]=[];
    const reader=createFeedReader(signal,feed=>{
      setFeeds(current=>current.map(f=>f.key===feed.key?feed:f));
      if(feed.page){
        cache.current.set(feed.key,{at:Date.now(),page:feed.page});
        setThreads(current=>mergeThreads(current,feed.page!.threads.map(t=>({...t,account:feed.account}))));
      }
    });
    void discoverInbox(signal,fetch,result=>{
      setWorkspace(result);
      const added=scopedFeeds(result.accounts,{brand,account,channel,kind}).filter(f=>!seen.has(f.key));
      const cached:InboxThread[]=[];
      for(const feed of added){
        seen.add(feed.key);
        const hit=cache.current.get(feed.key);
        if(hit&&!feed.blocked&&!feed.account.paused&&feed.account.capabilities?.validationState==="current"
          &&feed.account.capabilities[feed.kind==="message"?"messages":"comments"]==="available"&&Date.now()-hit.at<30000){
          feed.page=hit.page;
          cached.push(...hit.page.threads.map(t=>({...t,account:feed.account})));
        }
      }
      if(cached.length)setThreads(current=>mergeThreads(current,cached));
      if(added.length){setFeeds(current=>[...current,...added]);checks.push(reader.add(added.filter(f=>!f.page)));}
    },brand).then(async()=>{await Promise.all(checks);}).catch(e=>{if(!signal.aborted)setError(e.message);}).finally(()=>{if(!signal.aborted)setLoading(false);});
    return()=>controller.abort();
  },[refresh,brand,account,channel,kind]);
  useEffect(()=>()=>{detailRequest.current?.abort();pageRequest.current?.abort();},[]);
  function clearDetail(){detailRequest.current?.abort();setSelected(null);setHistory(null);setReadError("");setReading(false);}
  function resetResults(){pageRequest.current?.abort();setPaging("");clearDetail();setLoading(true);setThreads([]);setFeeds([]);setError("");}
  function reload(){cache.current.clear();resetResults();setRefresh(value=>value+1);}
  async function read(thread:InboxThread,more=false){
    detailRequest.current?.abort();const controller=new AbortController();detailRequest.current=controller;
    setSelected(thread);setReadError("");setReading(true);if(!more)setHistory(null);
    try {
      const result=await socialRequest<History>("social_thread_read",{brandId:thread.account.brand.id,accountId:thread.account.id,threadId:thread.id,...(more&&history?.nextCursor?{cursor:history.nextCursor}:{})},controller.signal);
      if(controller.signal.aborted)return;
      setHistory(current=>more&&current?{...result,items:[...new Map([...current.items,...result.items].map(i=>[i.id,i])).values()]}:result);
      // Add readable message text to local search after opening a conversation.
      setThreads(current=>current.map(t=>threadKey(t)===threadKey(thread)?{...t,preview:result.items.filter(i=>i.role!=="post_context").slice(-2).map(i=>({id:i.id,text:i.text,senderName:i.senderName}))}:t));
    } catch(e){if(!controller.signal.aborted)setReadError(e instanceof Error?e.message:"History could not be loaded.");}
    finally{if(!controller.signal.aborted)setReading(false);}
  }
  async function more(feed:Feed){
    if(!feed.page?.nextCursor)return;
    pageRequest.current?.abort();const controller=new AbortController();pageRequest.current=controller;setPaging(feed.key);
    try {
      const page=await socialRequest<InboxPage>("social_inbox",{brandId:feed.account.brand.id,accountId:feed.account.id,kind:feed.kind,cursor:feed.page.nextCursor,limit:10},controller.signal);
      if(controller.signal.aborted)return;
      setThreads(current=>mergeThreads(current,page.threads.map(t=>({...t,account:feed.account}))));
      setFeeds(current=>current.map(f=>f.key===feed.key?{...f,page,error:undefined}:f));
    }catch(e){if(!controller.signal.aborted)setFeeds(current=>current.map(f=>f.key===feed.key?{...f,error:e instanceof Error?e.message:"This page could not be loaded."}:f));}
    finally{if(!controller.signal.aborted)setPaging("");}
  }
  async function retry(feed:Feed){
    cache.current.delete(feed.key);
    pageRequest.current?.abort();const controller=new AbortController();pageRequest.current=controller;setPaging(feed.key);
    setFeeds(current=>current.map(f=>f.key===feed.key?{...f,loading:true,error:undefined}:f));
    try{
      if(feed.blocked)await socialRequest("social_account_validate",{brandId:feed.account.brand.id,accountId:feed.account.id},controller.signal);
      await readFeeds([{...feed,blocked:false}],controller.signal,updated=>{
        setFeeds(current=>current.map(f=>f.key===updated.key?updated:f));
        if(updated.page)setThreads(current=>mergeThreads(current,updated.page!.threads.map(t=>({...t,account:feed.account}))));
      });
    }catch(e){if(!controller.signal.aborted)setFeeds(current=>current.map(f=>f.key===feed.key?{...f,loading:false,error:e instanceof Error?e.message:"This account could not be checked."}:f));}
    finally{if(!controller.signal.aborted)setPaging("");}
  }
  const recent=recentMessages(feeds);
  const visible=filterThreads([...threads,...recent],{brand,account,channel,kind,query});
  const visibleFeeds=feeds.filter(f=>(!brand||f.account.brand.id===brand)&&(!account||f.account.id===account)&&(!channel||f.account.provider===channel)&&(!kind||f.kind===kind));
  const availableAccounts=workspace.accounts.filter(a=>(!brand||a.brand.id===brand)&&(!channel||a.provider===channel));
  return <>
    <header className="workspace-heading"><div><p className="workspace-kicker">{workspace.brands.find(b=>b.id===brand)?.name || "All brands"}</p><h1>Social inbox</h1><p>Messages and comments across your connected accounts.</p></div><div className="inbox-heading-actions">{workspace.tiktokConfigured && <a className="secondary dark" href={"/connect/tiktok"+(brand?"?brand="+encodeURIComponent(brand):"")}><ProviderIcon provider="tiktok" size={18}/> Connect TikTok</a>}<a className="secondary dark" href={"/connect/youtube"+(brand?"?brand="+encodeURIComponent(brand):"")}>Connect YouTube</a><button disabled={loading} onClick={reload}>{loading?"Checking accounts…":"Refresh inbox"}</button></div></header>
    <div className="inbox-brief-note"><span>{visible.length} loaded threads{recent.length?" · Recent messages · Updating…":loading?" · Updating…":""}</span><details><summary>Coverage</summary><p>Results load in pages. Search covers loaded text. Open a thread for its messages. YouTube includes published video comments and replies; some history is unavailable.</p></details></div>
    <section className="inbox-filters" aria-label="Inbox filters">
      <label>Brand<select value={brand} onChange={e=>{selectWorkspaceBrand(e.target.value);setBrand(e.target.value);setAccount("");resetResults();}}><option value="">All brands</option>{workspace.brands.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
      <label>Channel<select value={channel} onChange={e=>{setChannel(e.target.value);setAccount("");resetResults();}}><option value="">All channels</option>{["facebook","instagram","youtube","tiktok"].map(p=><option key={p} value={p}>{channelNames[p]}</option>)}</select></label>
      <label>Account<select value={account} onChange={e=>{setAccount(e.target.value);resetResults();}}><option value="">All accounts</option>{availableAccounts.map(a=><option key={a.id} value={a.id}>{accountLabel(a)}</option>)}</select></label>
      <label>Type<select value={kind} onChange={e=>{setKind(e.target.value);resetResults();}}><option value="">Messages & comments</option><option value="message">Messages</option><option value="comment">Comments</option></select></label>
      <label className="inbox-search">Search loaded text<input type="search" value={query} onChange={e=>{setQuery(e.target.value);clearDetail();}} placeholder="Text, account or brand…"/></label>
    </section>
    {(error||workspace.errors.length>0)&&<div className="inbox-error" role="alert">{error&&<p>{error}</p>}{workspace.errors.map(e=><p key={e}>{e}</p>)}</div>}
    {loading&&!visible.length&&<DataLoading label="Checking connected accounts…" compact/>}
    <details className="inbox-coverage"><summary>Account checks · {visibleFeeds.filter(f=>!!f.page).length} loaded · {visibleFeeds.filter(f=>!!f.error).length} need attention</summary><div className="inbox-check-list">{visibleFeeds.map(f=><FeedCheck key={f.key} feed={f} busy={!!paging} onMore={()=>void more(f)} onRetry={()=>void retry(f)}/>)}</div></details>
    {!loading&&!workspace.accounts.length?<div className="inbox-empty"><h2>No supported accounts connected</h2><p>Connect Facebook, Instagram or YouTube to a brand, then refresh this inbox.</p><a href="/accounts">Open Connections →</a></div>:<section className="inbox-reader" aria-label="Messages and comments">
      <div className="inbox-list" aria-label="Loaded threads">{visible.map(t=><button key={threadKey(t)} className={selected&&threadKey(selected)===threadKey(t)?"selected":""} onClick={()=>void read(t)}><span className="inbox-thread-meta"><ProviderIcon provider={t.account.provider} size={18}/>{channelNames[t.account.provider]}<span>{t.kind==="message"?"Message":"Comments"}</span></span><strong>{t.account.name}</strong><small>{t.account.brand.name} · {t.account.customer}</small><p>{t.preview?.map(p=>`${p.senderName?`${p.senderName}: `:""}${p.text}`).join(" · ") || t.postContext?.text || "Open conversation to read messages"}</p><span className="inbox-thread-footer"><time>{time(t.last_inbound_at)}</time><span>{readable(t.status)}</span></span></button>)}{!visible.length&&!loading&&<div className="inbox-empty"><h2>No loaded threads match</h2><p>Review account checks and coverage above. This does not establish that the provider inbox is empty.</p></div>}</div>
      <div className="inbox-detail" aria-busy={reading}>{selected?<><header><div><p>{selected.account.brand.name} · {selected.account.customer}</p><h2>{selected.account.name}</h2><span>{channelNames[selected.account.provider]} · {selected.kind==="message"?"Message conversation":"Comment thread"}</span></div><button className="secondary" onClick={clearDetail}>Close</button></header>{reading&&<DataLoading label="Reading thread…" compact/>}{readError&&<p role="alert" className="inbox-error">{readError}</p>}{history&&<><div className="inbox-history-note"><strong>{history.coverage.complete?"History loaded":"Limited history"}</strong>{history.coverage.gaps.length>0&&<details><summary>Details</summary>{history.coverage.gaps.map(g=><p key={g}>{readable(g)}</p>)}</details>}</div><div className="inbox-messages">{history.items.map(i=><article key={i.id} className={i.role==="post_context"?"inbox-post-context":""}><header><strong>{i.role==="post_context"?"Post context":i.senderName||i.from}</strong><time>{time(i.at)}</time></header><p>{i.text||"No readable text"}</p>{i.parentId&&<small>Reply</small>}{i.attachments&&<small>Review attachments in the provider app.</small>}</article>)}</div>{history.nextCursor&&<button disabled={reading} onClick={()=>void read(selected,true)}>Load more comments and replies</button>}{history.coverage.sourceUrl&&/^https:\/\/(www\.)?(facebook\.com|instagram\.com|youtube\.com)\//.test(history.coverage.sourceUrl)&&<a target="_blank" rel="noopener noreferrer" href={history.coverage.sourceUrl}>Open original thread ↗</a>}</>}<footer>{selected.account.provider==="tiktok"?<span>Read-only</span>:selected.account.provider==="youtube"&&!selected.account.capabilities?.replyComments?<a target="_blank" rel="noopener noreferrer" href="https://studio.youtube.com/">Reply in YouTube Studio ↗</a>:<a href={`/conversations?brand=${encodeURIComponent(selected.account.brand.id)}&account=${encodeURIComponent(selected.account.id)}`}>Open brand workspace to prepare a reply →</a>}</footer></>:<div className="inbox-empty"><div className="inbox-empty-mark" aria-hidden="true">↗</div><h2>Select a message or comment thread</h2><p>Read the available history here. Your brand and account remain visible throughout.</p></div>}</div>
    </section>}
  </>;
}
