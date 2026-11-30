import ProviderIcon from "../ProviderIcon";
import { channelNames } from "../ConnectionTable";
import type { Feed } from "./inbox-data";
export function feedStatus(feed:Feed) {
  if(feed.account.paused)return "Paused";
  if(feed.loading)return "Checking…";
  if(feed.error)return feed.blocked?"Access unavailable":"Check failed";
  if(feed.page)return feed.page.nextCursor?"Loaded · more available":feed.page.coverage.complete?"Loaded":"Loaded · limited coverage";
  return "Waiting";
}
export default function FeedCheck({feed,busy,onMore,onRetry}:{feed:Feed;busy:boolean;onMore:()=>void;onRetry:()=>void}) {
  const name=feed.account.provider==="instagram"&&!feed.account.name.startsWith("@")?`@${feed.account.name}`:feed.account.name;
  const diagnostics=[...(feed.error?[feed.error]:[]),...(feed.page?.coverage.gaps || []).map(g=>g.replaceAll("_"," ")),...(feed.page?.ordering?[feed.page.ordering]:[])];
  return <article className={`inbox-check-row${feed.error?" inbox-check-error":""}`}>
    <div className="inbox-check-identity"><ProviderIcon provider={feed.account.provider} size={18}/><div><strong>{channelNames[feed.account.provider]} · {name}</strong><small>{feed.account.brand.name} · {feed.kind==="message"?"Messages":"Comments"}</small></div></div>
    <span className="inbox-check-status">{feedStatus(feed)}</span>
    <div className="inbox-check-actions">
      {!!feed.page?.nextCursor&&<button disabled={busy||feed.loading} onClick={onMore}>Load more</button>}
      {!!feed.error&&!feed.account.paused&&(!feed.blocked||["owner","admin"].includes(feed.account.brand.role))&&<button disabled={busy||feed.loading} onClick={onRetry}>Retry</button>}
      {!!feed.error&&<a href={`/conversations?brand=${encodeURIComponent(feed.account.brand.id)}&account=${encodeURIComponent(feed.account.id)}&tab=Connections`}>Manage</a>}
      {diagnostics.length>0&&<details><summary>Details</summary>{diagnostics.map((text,index)=><p key={index}>{text}</p>)}</details>}
    </div>
  </article>;
}
