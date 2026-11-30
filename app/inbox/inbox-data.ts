export type InboxBrand = { id: string; name: string; customer_id: string; role: string };
export type InboxAccount = { id: string; name: string; provider: string; asset_id: string; paused?: number; status: string; brand: InboxBrand; customer: string };
export type InboxThread = { id: string; provider_id: string; kind: string; status: string; previewComplete?: boolean; last_inbound_at?: number | null; source_url?: string | null; postContext?: { text: string }; preview?: { id: string; text: string; senderName?: string }[]; account: InboxAccount };
export type InboxPage = { threads: Omit<InboxThread,"account">[]; nextCursor?: string | null; coverage: { complete: boolean; pages: number; gaps: string[] }; ordering?: string };
export type History = { items: { id: string; text: string; from: string; senderName?: string; at: number | null; attachments: boolean; role?: string; parentId?: string }[]; nextCursor?: string | null; coverage: { complete: boolean; gaps: string[]; sourceUrl?: string | null } };
export type Feed = { key: string; account: InboxAccount; kind: "message" | "comment"; page?: InboxPage; error?: string; loading?: boolean };
export const supportedChannels = ["facebook", "instagram", "youtube"];
export async function socialRequest<T>(action: string, args: Record<string,unknown>, signal: AbortSignal, request: typeof fetch = fetch): Promise<T> {
  const response = await request("/api/social", { method: "POST", signal, cache: "no-store", headers: {"content-type":"application/json"}, body: JSON.stringify({action,args}) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "This account could not be checked.");
  return data;
}
export async function discoverInbox(signal: AbortSignal, request: typeof fetch = fetch) {
  const workspace = await socialRequest<{ brands: InboxBrand[]; customers: { id: string; name: string }[] }>("social_workspace_list",{},signal,request);
  const accounts: InboxAccount[] = [], errors: string[] = [];
  for (let start = 0; start < workspace.brands.length && !signal.aborted; start += 4) {
    await Promise.all(workspace.brands.slice(start,start+4).map(async brand => {
      try {
        const result = await socialRequest<{accounts:Omit<InboxAccount,"brand"|"customer">[]}>("social_account_list",{brandId:brand.id},signal,request);
        accounts.push(...result.accounts.filter(a=>supportedChannels.includes(a.provider)).map(a=>({...a,brand,customer:workspace.customers.find(c=>c.id===brand.customer_id)?.name || ""})));
      } catch (error) { if (!signal.aborted) errors.push(`${brand.name}: ${error instanceof Error ? error.message : "Connections could not be loaded."}`); }
    }));
  }
  return {brands:workspace.brands,accounts:accounts.sort((a,b)=>a.name.localeCompare(b.name)),errors};
}
export function feedsFor(accounts: InboxAccount[]): Feed[] {
  return accounts.flatMap(account => (account.provider === "youtube" ? ["comment"] as const : ["message","comment"] as const).map(kind=>({key:`${account.id}:${kind}`,account,kind,...(account.paused ? {error:"Connection paused. Resume it in Connections to check this account."} : {})})));
}
export async function readFeeds(feeds: Feed[], signal: AbortSignal, receive: (feed: Feed)=>void, request: typeof fetch = fetch) {
  const active = feeds.filter(f=>!f.account.paused);
  for (let start = 0; start < active.length && !signal.aborted; start += 2) {
    await Promise.all(active.slice(start,start+2).map(async feed=>{
      if (signal.aborted) return;
      receive({...feed,loading:true});
      try {
        const page = await socialRequest<InboxPage>("social_inbox",{brandId:feed.account.brand.id,accountId:feed.account.id,kind:feed.kind,limit:10},signal,request);
        if (!signal.aborted) receive({...feed,page,loading:false,error:undefined});
      } catch(error) { if (!signal.aborted) receive({...feed,loading:false,error:error instanceof Error ? error.message : "This account could not be checked."}); }
    }));
  }
}
export function mergeThreads(previous: InboxThread[], next: InboxThread[]) {
  return [...new Map([...previous,...next].map(thread=>[`${thread.account.id}:${thread.kind}:${thread.id}`,thread])).values()];
}
export function filterThreads(threads: InboxThread[], filters: {brand:string;account:string;channel:string;kind:string;query:string}) {
  const needle=filters.query.trim().toLowerCase();
  return threads.filter(t=>!(t.kind==="comment"&&t.previewComplete===true&&t.preview?.length===0) && (!filters.brand || t.account.brand.id===filters.brand) && (!filters.account || t.account.id===filters.account) && (!filters.channel || t.account.provider===filters.channel) && (!filters.kind || t.kind===filters.kind) && `${t.account.name} ${t.account.brand.name} ${t.account.customer} ${t.provider_id} ${t.postContext?.text || ""} ${t.preview?.map(p=>`${p.senderName || ""} ${p.text}`).join(" ") || ""}`.toLowerCase().includes(needle))
    .sort((a,b)=>(b.last_inbound_at || 0)-(a.last_inbound_at || 0));
}
