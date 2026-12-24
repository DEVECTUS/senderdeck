export type InboxBrand = { id: string; name: string; customer_id: string; role: string };
export type InboxAccount = { recent?: Pick<InboxThread,'id'|'provider_id'|'kind'|'status'|'last_inbound_at'>[]; id: string; name: string; provider: string; asset_id: string; paused?: number; status: string; capabilities?: {replyComments?:boolean;messages?:string;comments?:string;validationState?:string}; brand: InboxBrand; customer: string };
export type InboxThread = { id: string; provider_id: string; kind: string; status: string; previewComplete?: boolean; last_inbound_at?: number | null; source_url?: string | null; postContext?: { text: string }; preview?: { id: string; text: string; senderName?: string }[]; account: InboxAccount };
export type InboxPage = { threads: Omit<InboxThread,"account">[]; nextCursor?: string | null; coverage: { complete: boolean; pages: number; gaps: string[] }; ordering?: string };
export type History = { items: { id: string; text: string; from: string; senderName?: string; at: number | null; attachments: boolean; role?: string; parentId?: string }[]; nextCursor?: string | null; coverage: { complete: boolean; gaps: string[]; sourceUrl?: string | null } };
export type Feed = { key: string; account: InboxAccount; kind: "message" | "comment"; page?: InboxPage; error?: string; loading?: boolean; blocked?: boolean };
export const supportedChannels = ["facebook", "instagram", "youtube", "tiktok"];
class TemporaryFeedError extends Error {}
export async function socialRequest<T>(action: string, args: Record<string,unknown>, signal: AbortSignal, request: typeof fetch = fetch): Promise<T> {
  const timeout = AbortSignal.timeout(45000);
  let response: Response;
  try { response = await request("/api/social", { method: "POST", signal: AbortSignal.any([signal,timeout]), cache: "no-store", headers: {"content-type":"application/json"}, body: JSON.stringify({action,args}) }); } catch (error) {
    if (timeout.aborted && !signal.aborted) throw new Error("This account check took too long. Other accounts can still be used; retry this check when ready.");
    throw error;
  }
  const data = await response.json();
  if (action==="social_inbox" && response.status===502 && data.error==="Meta could not be reached. No credential verdict was obtained.")
    throw new TemporaryFeedError(data.error);
  if (!response.ok) throw new Error(data.error || "This account could not be checked.");
  return data;
}
export type InboxDiscovery = {tiktokConfigured?:boolean;brands: InboxBrand[];accounts:InboxAccount[];errors:string[]};
export async function discoverInbox(signal: AbortSignal, request: typeof fetch = fetch, progress?: (result:InboxDiscovery)=>void, inboxBrand="") {
  type Row = Omit<InboxAccount,"brand"|"customer">;
  const workspace = await socialRequest<{ tiktokConfigured?:boolean; brands: InboxBrand[]; customers: { id: string; name: string }[]; directory?: Record<string, Row[]> }>("social_workspace_list",{directory:true,inboxBrand},signal,request);
  const accounts: InboxAccount[] = [], errors: string[] = [];
  const publish=()=>{if(!signal.aborted)progress?.({tiktokConfigured:workspace.tiktokConfigured,brands:workspace.brands,accounts:[...accounts].sort((a,b)=>a.name.localeCompare(b.name)),errors:[...errors]});};
  publish();
  for (let start = 0; start < workspace.brands.length && !signal.aborted; start += 4) {
    await Promise.all(workspace.brands.slice(start,start+4).map(async brand => {
      try {
        const result = workspace.directory ? {accounts:workspace.directory[brand.id] ?? []}
          : await socialRequest<{accounts:Row[]}>("social_account_list",{brandId:brand.id},signal,request);
        accounts.push(...result.accounts.filter(a=>supportedChannels.includes(a.provider)).map(a=>({...a,brand,customer:workspace.customers.find(c=>c.id===brand.customer_id)?.name || ""})));
      } catch (error) { if (!signal.aborted) errors.push(`${brand.name}: ${error instanceof Error ? error.message : "Connections could not be loaded."}`); }
      publish();
    }));
  }
  return {tiktokConfigured:workspace.tiktokConfigured,brands:workspace.brands,accounts:accounts.sort((a,b)=>a.name.localeCompare(b.name)),errors};
}
const platformNames:Record<string,string>={facebook:"Facebook",instagram:"Instagram",youtube:"YouTube",tiktok:"TikTok"};
export function accountLabel(account:InboxAccount) {
  const name=account.provider==="instagram"&&!account.name.startsWith("@")?`@${account.name}`:account.name;
  return `${platformNames[account.provider] || account.provider} · ${name} · ${account.brand.name}`;
}
export function feedsFor(accounts: InboxAccount[]): Feed[] {
  return accounts.flatMap(account => (["youtube","tiktok"].includes(account.provider) ? ["comment"] as const : ["message","comment"] as const).map(kind=>{
    const blocked=["revoked","expired","pending_authorization","validation_failed","disconnected"].includes(account.status);
    const unavailable=account.capabilities?.validationState==="current" && account.capabilities[kind==="message"?"messages":"comments"]==="unavailable";
    const error=account.paused?"Connection paused. Resume it in Connections to check this account."
      :blocked?"This connection needs an access recheck. Healthy accounts will load without waiting for it."
      :unavailable?`${kind==="message"?"Messages are":"Comments are"} not available with this connection’s current access.`:undefined;
    return {key:`${account.id}:${kind}`,account,kind,blocked:blocked||unavailable,...(error?{error}:{})};
  }));
}
export function scopedFeeds(accounts:InboxAccount[],filters:{brand:string;account:string;channel:string;kind:string}){
  return feedsFor(accounts.filter(a=>(!filters.brand||a.brand.id===filters.brand)&&(!filters.account||a.id===filters.account)&&(!filters.channel||a.provider===filters.channel)))
    .filter(f=>!filters.kind||f.kind===filters.kind).sort((a,b)=>Number(a.kind==="comment")-Number(b.kind==="comment"));
}
export function recentMessages(feeds:Feed[]):InboxThread[]{
  return feeds.flatMap(f=>f.kind==="message"&&!f.account.paused&&!f.blocked&&!f.page&&!f.error
    ? (f.account.recent??[]).map(t=>({...t,account:f.account})):[]);
}
// A shared queue starts the next feed as soon as any slot is free. It can accept
// accounts while other brands are still being discovered, without batch barriers.
export function createFeedReader(signal:AbortSignal,receive:(feed:Feed)=>void,request:typeof fetch=fetch) {
  const queue:Array<{feed:Feed;done:()=>void}>=[];let running=0;
  async function read(feed:Feed) {
    receive({...feed,loading:true,error:undefined});
    try {
      const load=()=>socialRequest<InboxPage>("social_inbox",{brandId:feed.account.brand.id,accountId:feed.account.id,kind:feed.kind,limit:10,compact:true},signal,request);
      const page=await load().catch(error=>{
        if(signal.aborted || !(error instanceof TemporaryFeedError))throw error;
        return load();
      });
      if(!signal.aborted)receive({...feed,page,loading:false,error:undefined});
    } catch(error) {if(!signal.aborted)receive({...feed,loading:false,error:error instanceof Error?error.message:"This account could not be checked."});}
  }
  function pump(){
    if(signal.aborted){for(const job of queue.splice(0))job.done();return;}
    while(running<4&&queue.length){const job=queue.shift()!;running++;void read(job.feed).finally(()=>{running--;job.done();pump();});}
  }
  return { add(feeds:Feed[]) {const jobs=feeds.filter(f=>!f.account.paused&&!f.blocked).map(feed=>new Promise<void>(done=>{queue.push({feed,done});}));pump();return Promise.all(jobs).then(()=>{});} };
}
export async function readFeeds(feeds: Feed[], signal: AbortSignal, receive: (feed: Feed)=>void, request: typeof fetch = fetch) {
  await createFeedReader(signal,receive,request).add(feeds);
}
export function mergeThreads(previous: InboxThread[], next: InboxThread[]) {
  return [...new Map([...previous,...next].map(thread=>[`${thread.account.id}:${thread.kind}:${thread.id}`,thread])).values()];
}
export function filterThreads(threads: InboxThread[], filters: {brand:string;account:string;channel:string;kind:string;query:string}) {
  const needle=filters.query.trim().toLowerCase();
  return threads.filter(t=>!(t.kind==="comment"&&t.previewComplete===true&&t.preview?.length===0) && (!filters.brand || t.account.brand.id===filters.brand) && (!filters.account || t.account.id===filters.account) && (!filters.channel || t.account.provider===filters.channel) && (!filters.kind || t.kind===filters.kind) && `${t.account.name} ${t.account.brand.name} ${t.account.customer} ${t.provider_id} ${t.postContext?.text || ""} ${t.preview?.map(p=>`${p.senderName || ""} ${p.text}`).join(" ") || ""}`.toLowerCase().includes(needle))
    .sort((a,b)=>(b.last_inbound_at || 0)-(a.last_inbound_at || 0));
}
