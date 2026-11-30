"use client";
import { useEffect, useRef, useState } from "react";
import DataLoading from "../DataLoading";
import ProviderIcon from "../ProviderIcon";
import { channelNames } from "../ConnectionTable";
import { discoverInbox, feedsFor, filterThreads, mergeThreads, readFeeds, socialRequest, type Feed, type History, type InboxAccount, type InboxBrand, type InboxPage, type InboxThread } from "./inbox-data";
const readable=(value:string)=>value.replaceAll("_"," ");
const threadKey=(thread:InboxThread)=>`${thread.account.id}:${thread.kind}:${thread.id}`;
const time=(at?:number|null)=>at ? new Intl.DateTimeFormat("en-AU",{dateStyle:"medium",timeStyle:"short"}).format(at) : "Date unavailable";
export default function Inbox() {
  const [workspace,setWorkspace]=useState<{brands:InboxBrand[];accounts:InboxAccount[];errors:string[]}>({brands:[],accounts:[],errors:[]});
  const [feeds,setFeeds]=useState<Feed[]>([]),[threads,setThreads]=useState<InboxThread[]>([]),[loading,setLoading]=useState(true),[refresh,setRefresh]=useState(0),[error,setError]=useState("");
  const [brand,setBrand]=useState(""),[account,setAccount]=useState(""),[channel,setChannel]=useState(""),[kind,setKind]=useState(""),[query,setQuery]=useState("");
  const [selected,setSelected]=useState<InboxThread|null>(null),[history,setHistory]=useState<History|null>(null),[reading,setReading]=useState(false),[readError,setReadError]=useState(""),[paging,setPaging]=useState("");
  const detailRequest=useRef<AbortController|null>(null),pageRequest=useRef<AbortController|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    void discoverInbox(controller.signal).then(async result=>{
      if(controller.signal.aborted)return;
      setWorkspace(result);const initial=feedsFor(result.accounts);setFeeds(initial);
      await readFeeds(initial,controller.signal,feed=>{
        setFeeds(current=>current.map(f=>f.key===feed.key?feed:f));
        if(feed.page)setThreads(current=>mergeThreads(current,feed.page!.threads.map(t=>({...t,account:feed.account}))));
      });
    }).catch(e=>{if(!controller.signal.aborted)setError(e.message);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return()=>controller.abort();
  },[refresh]);
  useEffect(()=>()=>{detailRequest.current?.abort();pageRequest.current?.abort();},[]);
  function clearDetail(){detailRequest.current?.abort();setSelected(null);setHistory(null);setReadError("");setReading(false);}
  function reload(){pageRequest.current?.abort();setPaging("");clearDetail();setLoading(true);setThreads([]);setFeeds([]);setError("");setRefresh(value=>value+1);}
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
  const visible=filterThreads(threads,{brand,account,channel,kind,query});
  const visibleFeeds=feeds.filter(f=>(!brand||f.account.brand.id===brand)&&(!account||f.account.id===account)&&(!channel||f.account.provider===channel)&&(!kind||f.kind===kind));
  const availableAccounts=workspace.accounts.filter(a=>(!brand||a.brand.id===brand)&&(!channel||a.provider===channel));
  return <>
    <header className="workspace-heading"><div><p className="workspace-kicker">ALL BRANDS</p><h1>Social inbox</h1><p>Facebook and Instagram messages, plus comments and replies from connected channels.</p></div><div className="inbox-heading-actions"><a className="secondary dark" href="/connect/youtube">Connect YouTube</a><button disabled={loading} onClick={reload}>{loading?"Checking accounts…":"Refresh inbox"}</button></div></header>
    <div className="inbox-scope-note"><strong>Available provider results</strong><span>Results arrive in pages. Search covers loaded text; open a conversation to read its messages. YouTube covers published video comments and replies. Coverage limits and failed accounts are shown below.</span></div>
    <section className="inbox-filters" aria-label="Inbox filters">
      <label>Brand<select value={brand} onChange={e=>{setBrand(e.target.value);setAccount("");clearDetail();}}><option value="">All brands</option>{workspace.brands.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
      <label>Channel<select value={channel} onChange={e=>{setChannel(e.target.value);setAccount("");clearDetail();}}><option value="">All channels</option>{["facebook","instagram","youtube"].map(p=><option key={p} value={p}>{channelNames[p]}</option>)}</select></label>
      <label>Account<select value={account} onChange={e=>{setAccount(e.target.value);clearDetail();}}><option value="">All accounts</option>{availableAccounts.map(a=><option key={a.id} value={a.id}>{a.name} · {a.brand.name}</option>)}</select></label>
      <label>Type<select value={kind} onChange={e=>{setKind(e.target.value);clearDetail();}}><option value="">Messages & comments</option><option value="message">Messages</option><option value="comment">Comments</option></select></label>
      <label className="inbox-search">Search loaded text<input type="search" value={query} onChange={e=>{setQuery(e.target.value);clearDetail();}} placeholder="Text, account or brand…"/></label>
    </section>
    {(error||workspace.errors.length>0)&&<div className="inbox-error" role="alert">{error&&<p>{error}</p>}{workspace.errors.map(e=><p key={e}>{e}</p>)}</div>}
    {loading&&<DataLoading label="Checking connected accounts…" compact/>}
    <details className="inbox-coverage" open={visibleFeeds.some(f=>!!f.error)}><summary>Account checks · {visibleFeeds.filter(f=>!!f.page).length} checked / {visibleFeeds.length} feeds · {visible.length} loaded threads</summary><div className="inbox-check-grid">{visibleFeeds.map(f=><article key={f.key} className={f.error?"inbox-check-error":""}><strong><ProviderIcon provider={f.account.provider} size={16}/>{f.account.name} · {f.kind==="message"?"Messages":"Comments"}</strong><small>{f.account.brand.name} · {f.account.customer}</small><p>{f.loading?"Checking…":f.error||(!f.page?(loading?"Waiting to check…":"Not checked."):f.page.coverage.complete?"This provider page was retrieved.":"Partial coverage")}</p>{f.page?.coverage.gaps.map(g=><small key={g}>{readable(g)}</small>)}{f.page?.ordering&&<small>{f.page.ordering}</small>}{f.page?.nextCursor&&<button disabled={!!paging||loading} onClick={()=>void more(f)}>{paging===f.key?"Loading…":"Load next page"}</button>}{f.account.paused&&<a href={`/conversations?brand=${encodeURIComponent(f.account.brand.id)}&account=${encodeURIComponent(f.account.id)}&tab=Connections`}>Manage connection</a>}</article>)}</div></details>
    {!loading&&!workspace.accounts.length?<div className="inbox-empty"><h2>No supported accounts connected</h2><p>Connect Facebook, Instagram or YouTube to a brand, then refresh this inbox.</p><a href="/accounts">Open Connections →</a></div>:<section className="inbox-reader" aria-label="Messages and comments">
      <div className="inbox-list" aria-label="Loaded threads">{visible.map(t=><button key={threadKey(t)} className={selected&&threadKey(selected)===threadKey(t)?"selected":""} onClick={()=>void read(t)}><span className="inbox-thread-meta"><ProviderIcon provider={t.account.provider} size={18}/>{channelNames[t.account.provider]}<span>{t.kind==="message"?"Message":"Comments"}</span></span><strong>{t.account.name}</strong><small>{t.account.brand.name} · {t.account.customer}</small><p>{t.preview?.map(p=>`${p.senderName?`${p.senderName}: `:""}${p.text}`).join(" · ") || t.postContext?.text || "Open conversation to read messages"}</p><span className="inbox-thread-footer"><time>{time(t.last_inbound_at)}</time><span>{readable(t.status)}</span></span></button>)}{!visible.length&&!loading&&<div className="inbox-empty"><h2>No loaded threads match</h2><p>Review account checks and coverage above. This does not establish that the provider inbox is empty.</p></div>}</div>
      <div className="inbox-detail" aria-busy={reading}>{selected?<><header><div><p>{selected.account.brand.name} · {selected.account.customer}</p><h2>{selected.account.name}</h2><span>{channelNames[selected.account.provider]} · {selected.kind==="message"?"Message conversation":"Comment thread"}</span></div><button className="secondary" onClick={clearDetail}>Close</button></header>{reading&&<DataLoading label="Reading thread…" compact/>}{readError&&<p role="alert" className="inbox-error">{readError}</p>}{history&&<><div className="inbox-history-note"><strong>{history.coverage.complete?"Available history retrieved":"History has coverage limits"}</strong>{history.coverage.gaps.map(g=><p key={g}>{readable(g)}</p>)}</div><div className="inbox-messages">{history.items.map(i=><article key={i.id} className={i.role==="post_context"?"inbox-post-context":""}><header><strong>{i.role==="post_context"?"Post context":i.senderName||i.from}</strong><time>{time(i.at)}</time></header><p>{i.text||"No readable text"}</p>{i.parentId&&<small>Reply</small>}{i.attachments&&<small>Review attachments in the provider app.</small>}</article>)}</div>{history.nextCursor&&<button disabled={reading} onClick={()=>void read(selected,true)}>Load more comments and replies</button>}{history.coverage.sourceUrl&&/^https:\/\/(www\.)?(facebook\.com|instagram\.com|youtube\.com)\//.test(history.coverage.sourceUrl)&&<a target="_blank" rel="noopener noreferrer" href={history.coverage.sourceUrl}>Open original thread ↗</a>}</>}<footer>{selected.account.provider==="youtube"?<a target="_blank" rel="noopener noreferrer" href="https://studio.youtube.com/">Reply in YouTube Studio ↗</a>:<a href={`/conversations?brand=${encodeURIComponent(selected.account.brand.id)}&account=${encodeURIComponent(selected.account.id)}`}>Open brand workspace to prepare a reply →</a>}</footer></>:<div className="inbox-empty"><div className="inbox-empty-mark" aria-hidden="true">↗</div><h2>Select a message or comment thread</h2><p>Read the available history here. Your brand and account remain visible throughout.</p></div>}</div>
    </section>}
  </>;
}
