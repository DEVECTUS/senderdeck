"use client";

import { useEffect, useState } from "react";
import BrandMail from "./BrandMail";
import { socialRequest } from "./inbox/inbox-data";
import DataLoading from "./DataLoading";
import ConnectionCatalog from "./ConnectionCatalog";
import ConnectionTable, { channelNames } from "./ConnectionTable";
import { loadAccountOverview, type EmailConnection, type SocialConnection, type OverviewWorkspace } from "./account-overview-data";

export default function AccountOverview({initialBrand=""}:{initialBrand?:string}) {
  const [mail,setMail] = useState<EmailConnection|null>(null);
  const [saving,setSaving] = useState(false);
  const [feedback,setFeedback] = useState("");
  const [allEmails, setEmails] = useState<EmailConnection[]>([]), [allAccounts, setAccounts] = useState<SocialConnection[]>([]);
  const [workspace, setWorkspace] = useState<OverviewWorkspace | null>(null);
  const [errors, setErrors] = useState<string[]>([]), [loading, setLoading] = useState(true), [refresh, setRefresh] = useState(0);
  const [emailAvailable, setEmailAvailable] = useState(false), [socialComplete, setSocialComplete] = useState(false);
  const [failedBrandIds, setFailedBrandIds] = useState<string[]>([]);
  const [query, setQuery] = useState(""), [provider, setProvider] = useState("all");
  useEffect(() => {
    const controller = new AbortController();
    void loadAccountOverview(controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setEmails(result.emails); setAccounts(result.accounts); setWorkspace(result.workspace);
      setErrors(result.errors); setFailedBrandIds(result.failedBrandIds);
      setEmailAvailable(result.emailAvailable); setSocialComplete(result.socialComplete); setLoading(false);
    });
    return () => controller.abort();
  }, [refresh]);
  const brands = workspace?.brands || [];
  const selected = brands.find(b=>b.id===initialBrand);
  const unassigned = initialBrand==="unassigned";
  const available = socialComplete ? allEmails.filter(m=>!m.brand) : [];
  const emails = unassigned ? available : initialBrand ? allEmails.filter(m=>m.brand?.id===initialBrand) : allEmails;
  const accounts = initialBrand ? allAccounts.filter(a=>a.brand.id===initialBrand) : allAccounts;
  const customers = workspace?.customers.filter(c=>["owner","admin"].includes(c.role||"")) || [];
  const manage = selected && ["owner","admin"].includes(selected.role||"");
  const suffix = selected ? "?brand="+encodeURIComponent(selected.id) : "";
  async function save(action:string, args:Record<string,string|boolean>) {
    setSaving(true);
    setFeedback("");
    try {
      const result = await socialRequest<{brandId?:string}>(action,args,new AbortController().signal);
      if (result.brandId) {
        location.assign("/accounts?brand="+encodeURIComponent(result.brandId));
        return;
      }
      setMail(null);
      setLoading(true);
      setRefresh(n=>n+1);
      setFeedback(action==="social_email_link"?"Mailbox linked.":"Mailbox unlinked.");
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Could not save the change.");
    } finally { setSaving(false); }
  }
  const counts: Record<string, number | undefined> = {};
  for (const channel of ["google", "microsoft"]) counts[channel] = emailAvailable ? emails.filter(account => account.provider === channel).length : undefined;
  for (const channel of ["facebook", "instagram", "youtube", "whatsapp", "tiktok", "linkedin"]) counts[channel] = socialComplete && workspace ? accounts.filter(account => account.provider === channel).length : undefined;
  const hasRows=emails.length+accounts.length>0;
  return <div className="brand-layout">
    <aside className="brand-rail" aria-label="Brands">
      <h2>Brands</h2>
      <a href="/accounts" aria-current={!initialBrand?"page":undefined}>All brands <small>{brands.length}</small></a>
      {brands.map(b=>{
        const count = allAccounts.filter(a=>a.brand.id===b.id).length + allEmails.filter(m=>m.brand?.id===b.id).length;
        const customer = workspace?.customers.find(c=>c.id===b.customer_id)?.name;
        return <a key={b.id} href={"/accounts?brand="+encodeURIComponent(b.id)} aria-current={initialBrand===b.id?"page":undefined}>
          <i aria-hidden="true">{b.name.slice(0,2).toUpperCase()}</i>
          <span>{b.name}{customer && customer!==b.name && <small>{customer}</small>}</span>
          <small>{failedBrandIds.includes(b.id)||!emailAvailable?"?":count}</small>
        </a>;
      })}
      {emailAvailable && socialComplete && <a href="/accounts?brand=unassigned" aria-current={unassigned?"page":undefined}>Unassigned email <small>{available.length}</small></a>}
      {customers.length>0 ? <details><summary>＋ Add brand</summary>
        <form onSubmit={event=>{
          event.preventDefault();
          const data=new FormData(event.currentTarget);
          void save("social_brand_create",{customerId:String(data.get("customer")),name:String(data.get("name")).trim()});
        }}>
          <label>Customer<select name="customer" required defaultValue={selected?.customer_id || ""}><option value="">Choose customer</option>{customers.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label>Brand name<input name="name" maxLength={100} required pattern=".*[^ ].*"/></label>
          <button disabled={saving}>Create brand</button>
        </form>
      </details> : workspace && !workspace.customers.length && <a href="/conversations">Create workspace</a>}
    </aside>
    <section className="connections-list" aria-label="Your connections" aria-busy={loading}>
    <div className="brand-actions">
      <h2>{selected?.name || (unassigned?"Unassigned email":initialBrand ? loading?"Loading…":"Brand unavailable":"All brands")}</h2>
      {!unassigned && (!initialBrand || selected) && <>
        <button className="brand-read" onClick={()=>{setProvider("email");setQuery("");}}>Email</button>
        <a href={"/inbox"+suffix}>Social inbox</a>
        <a href={"/publishing"+suffix}>Publishing</a>
        <a href={"/conversations"+suffix}>Conversations</a>
      </>}
    </div>
    {feedback && <p role="status">{feedback}</p>}
    {manage && emailAvailable && socialComplete && <details className="brand-links" id="mailboxes" ref={node=>{if(node && location.hash==="#mailboxes") node.open=true;}}>
      <summary>Manage brand email · {emails.length}</summary>
      <p>Only you can read your mail. Brand members can see the mailbox label.</p>
      {emails.map(m=><div key={m.id}>{m.email} <button disabled={saving||loading} onClick={()=>{
        if (m.linkId && confirm("Remove "+m.email+" from "+selected.name+"? The mailbox stays connected."))
          void save("social_account_disconnect",{brandId:selected.id,accountId:m.linkId,confirmed:true});
      }}>Unlink</button></div>)}
      {available.length>0 && <form onSubmit={e=>{
        e.preventDefault();
        void save("social_email_link",{brandId:selected.id,emailAccountId:String(new FormData(e.currentTarget).get("mail"))});
      }}>
        <select name="mail" required aria-label="Unassigned mailbox" defaultValue=""><option value="">Choose mailbox</option>{available.map(m=><option key={m.id} value={m.id}>{m.email}</option>)}</select>
        <button disabled={saving||loading}>Link mailbox</button>
      </form>}
      <a href="/accounts#providers">Connect a new mailbox</a>
    </details>}
    {mail && <BrandMail key={mail.id} mail={mail} close={()=>setMail(null)}/>}
    <h2 className="workspace-section-title"><span>Connected</span><i aria-hidden="true"/><span className="workspace-section-count">{loading ? "…" : emails.length + accounts.length}{!loading && errors.length > 0 ? "+" : ""}</span></h2>
    <div className="connections-toolbar">
      <label><span className="sr-only">Search connected accounts</span><input type="search" placeholder="Search accounts or brands" value={query} onChange={event => setQuery(event.target.value)}/></label>
      <label><span className="sr-only">Channel</span><select value={provider} onChange={event => {setProvider(event.target.value); setMail(null);}}><option value="all">All channels</option><option value="email">Email</option>{Object.entries(channelNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>
      <span className="connection-total" aria-live="polite">{loading ? "Loading…" : `${emails.length + accounts.length}${errors.length ? "+" : ""} accounts`}</span>
      <button type="button" disabled={loading} onClick={() => { setMail(null); setLoading(true); setRefresh(value => value + 1); }}>Refresh</button>
    </div>
    {errors.length > 0 && <p className="connections-error" role="alert">{errors.join(" ")}</p>}
    {loading&&<DataLoading label={hasRows?"Refreshing connections…":"Loading connections…"} compact={hasRows}/>}
    {(!loading||hasRows)&&<ConnectionTable openMail={setMail} emails={emails} accounts={accounts} workspace={workspace} query={query} provider={provider} loading={loading} failedBrandIds={failedBrandIds.filter(id=>!initialBrand||id===initialBrand)}/>}
    {(!initialBrand || manage) && <ConnectionCatalog brandOnly={!!selected} counts={counts} brandId={selected?.id} loading={loading}/>}
    </section>
  </div>;
}
