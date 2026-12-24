"use client";
import Link from "next/link";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import { connectionChecks } from "./connection-checks";
import BrandIcon from "./BrandIcon";
import BrandMail from "./BrandMail";
import ProviderIcon from "./ProviderIcon";
import { socialRequest } from "./inbox/inbox-data";
import DataLoading from "./DataLoading";
import ConnectionCatalog from "./ConnectionCatalog";
import ConnectionTable, { channelNames } from "./ConnectionTable";
import { loadAccountOverview, type EmailConnection, type SocialConnection, type OverviewWorkspace } from "./account-overview-data";

export default function AccountOverview({initialBrand: startingBrand="", mailboxId=""}:{initialBrand?:string; mailboxId?:string}) {
  const picker = useRef<HTMLDialogElement>(null);
  const [pickerGroup, setPickerGroup] = useState("All");
  const [pickerKey, resetPicker] = useState(0);
  function showPicker(group = "All") {
    setPickerGroup(group);
    picker.current?.showModal();
  }
  const [initialBrand, setBrand] = useState(startingBrand);
  const activeBrand = useRef(initialBrand);
  const runChecks = useRef<() => void>(() => {});
  useEffect(() => {
    activeBrand.current = initialBrand;
    runChecks.current();
  }, [initialBrand]);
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
    const tick = () => runChecks.current();
    const timer = window.setInterval(tick, 60000);
    document.addEventListener("visibilitychange", tick);
    void loadAccountOverview(controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setEmails(result.emails); setAccounts(result.accounts); setWorkspace(result.workspace);
      setErrors(result.errors); setFailedBrandIds(result.failedBrandIds);
      setEmailAvailable(result.emailAvailable); setSocialComplete(result.socialComplete); setLoading(false);
      const run = connectionChecks(result.accounts, controller.signal, (before, after) => {
        setAccounts(rows => rows.map(row => row === before ? after : row));
      });
      runChecks.current = () => {
        const brand = activeBrand.current;
        void run(brand, () => !document.hidden && activeBrand.current === brand);
      };
      tick();
      if (!result.emails.some(mail => mail.provider === "google" && !mail.paused)) return;
      // Provider calls must never hold up the directory or overwrite brand links.
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]);
      void fetch("/api/accounts?view=senders", { cache: "no-store", signal })
        .then(async response => {
          if (!response.ok) throw new Error();
          const data: {accounts: EmailConnection[]} = await response.json();
          return new Map(data.accounts.map(account => [account.id, account]));
        })
        .catch(() => new Map<string, EmailConnection>())
        .then(details => {
          if (controller.signal.aborted) return;
          setEmails(rows => rows.map(row => {
            if (row.provider !== "google" || row.paused) return row;
            const live = details.get(row.id);
            return { ...row, senderIdentities: live?.senderIdentities ?? [],
              senderDiscoveryError: live && !live.paused ? live.senderDiscoveryError : "Could not check mailbox. Refresh to retry." };
          }));
        });
    });
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
      runChecks.current = () => {};
    };
  }, [refresh]);
  function selectBrand(id: string) {
    picker.current?.close();
    setBrand(id);
    setMail(null);
    setProvider("all");
    setQuery("");
    setFeedback("");
  }
  useEffect(() => {
    const restore = () => selectBrand(new URLSearchParams(location.search).get("brand") || "");
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  function switchBrand(event: MouseEvent<HTMLAnchorElement>) {
    if (location.pathname !== "/accounts" || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const target = new URL(event.currentTarget.href);
    if (location.href !== target.href) history.pushState(history.state, "", target.href);
    window.dispatchEvent(new Event("senderdeck-brand"));
    selectBrand(target.searchParams.get("brand") || "");
  }
  const brands = workspace?.brands || [];
  const selected = brands.find(b=>b.id===initialBrand);
  const unassigned = initialBrand==="unassigned";
  const available = socialComplete ? allEmails.filter(m=>!m.brand) : [];
  const emails = unassigned ? available : initialBrand ? allEmails.filter(m=>m.brand?.id===initialBrand) : allEmails;
  const accounts = initialBrand ? allAccounts.filter(a=>a.brand.id===initialBrand) : allAccounts;
  const numbers = accounts.filter(a=>a.provider==="whatsapp");
  const returnedMail = initialBrand === startingBrand && mailboxId ? allEmails.find(m=>m.id===mailboxId) : undefined;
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
      <a href="/accounts" onClick={switchBrand} aria-current={!initialBrand?"page":undefined}>All brands <small>{brands.length}</small></a>
      {brands.map(b=>{
        const count = allAccounts.filter(a=>a.brand.id===b.id).length + allEmails.filter(m=>m.brand?.id===b.id).length;
        const customer = workspace?.customers.find(c=>c.id===b.customer_id)?.name;
        return <a key={b.id} href={"/accounts?brand="+encodeURIComponent(b.id)} onClick={switchBrand} aria-current={initialBrand===b.id?"page":undefined}>
          <BrandIcon brand={b} allAccounts={allAccounts} refresh={refresh}/>
          <span>{b.name}{customer && customer!==b.name && <small>{customer}</small>}</span>
          <small>{failedBrandIds.includes(b.id)||!emailAvailable?"?":count}</small>
        </a>;
      })}
      {emailAvailable && socialComplete && <a href="/accounts?brand=unassigned" onClick={switchBrand} aria-current={unassigned?"page":undefined}>Unassigned email <small>{available.length}</small></a>}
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
    <section key={initialBrand} className="connections-list" aria-label="Your connections" aria-busy={loading}>
    <div className="brand-actions">
      <h2>{selected?.name || (unassigned?"Unassigned email":initialBrand ? loading?"Loading…":"Brand unavailable":"All brands")}</h2>
      {!unassigned && (!initialBrand || selected) && <>
        <button className="brand-read" aria-pressed={provider==="email"} onClick={()=>{setProvider(provider==="email"?"all":"email");setQuery("");setMail(null);}}>Email · {emailAvailable?emails.length:"…"}</button>
        <button className="brand-read" aria-pressed={provider==="whatsapp"} onClick={()=>{setProvider(provider==="whatsapp"?"all":"whatsapp");setQuery("");setMail(null);}}><ProviderIcon provider="whatsapp" size={16}/> WhatsApp · {socialComplete?numbers.length:"…"}</button>
        <Link prefetch={false} href={"/inbox"+suffix}>Social inbox</Link>
        <Link prefetch={false} href={"/publishing"+suffix}>Publishing</Link>
        <Link prefetch={false} href={"/conversations"+suffix}>Conversations</Link>
      </>}
    </div>
    {feedback && <p role="status">{feedback}</p>}
    {unassigned && available.length>0 && brands.some(b=>["owner","admin"].includes(b.role||"")) && <div className="brand-links">
      <form onSubmit={event=>{
        event.preventDefault();
        const fields=new FormData(event.currentTarget);
        void save("social_email_link",{brandId:String(fields.get("brand")),emailAccountId:String(fields.get("mail"))});
      }}>
        <select name="mail" required aria-label="Mailbox to assign" defaultValue=""><option value="">Choose mailbox</option>{available.map(m=><option key={m.id} value={m.id}>{m.email}</option>)}</select>
        <select name="brand" required aria-label="Destination brand" defaultValue=""><option value="">Choose brand</option>{brands.filter(b=>["owner","admin"].includes(b.role||"")).map(b=><option key={b.id} value={b.id}>{b.name} · {workspace?.customers.find(c=>c.id===b.customer_id)?.name}</option>)}</select>
        <button disabled={saving||loading}>Link mailbox</button>
      </form>
      <small>Only you can read your mail. Brand members can see the mailbox label.</small>
    </div>}
    {manage && emailAvailable && socialComplete && <details className="brand-links" id="mailboxes" ref={node=>{if(node && location.hash==="#mailboxes") node.open=true;}}>
      <summary>Manage email</summary>
      {returnedMail?.brand && <p role="status">{returnedMail.email} is linked to {returnedMail.brand.name}.</p>}
      <p>Only you can read your mail. Brand members can see the mailbox label.</p>
      {emails.map(m=><div key={m.id}>{m.email} <button disabled={saving||loading} onClick={()=>{
        if (m.linkId && confirm("Remove "+m.email+" from "+selected.name+"? The mailbox stays connected."))
          void save("social_account_disconnect",{brandId:selected.id,accountId:m.linkId,confirmed:true});
      }}>Unlink</button></div>)}
      {available.length>0 && <form onSubmit={e=>{
        e.preventDefault();
        void save("social_email_link",{brandId:selected.id,emailAccountId:String(new FormData(e.currentTarget).get("mail"))});
      }}>
        <select name="mail" required aria-label="Unassigned mailbox" defaultValue={returnedMail && !returnedMail.brand ? returnedMail.id : ""}><option value="">Choose mailbox</option>{available.map(m=><option key={m.id} value={m.id}>{m.email}</option>)}</select>
        <button disabled={saving||loading}>Link to {selected.name}</button>
      </form>}
      <button type="button" aria-haspopup="dialog" onClick={()=>showPicker("Email")}>Connect a new mailbox</button>
    </details>}
    {manage && provider==="whatsapp" && <p className="brand-links"><a href={"/connect/meta?provider=whatsapp&brand="+encodeURIComponent(selected.id)}>Connect WhatsApp to {selected.name}</a></p>}
    {mail && <BrandMail key={mail.id} mail={mail} close={()=>setMail(null)}/>}
    <h2 className="workspace-section-title"><span>Connected</span><i aria-hidden="true"/><span className="workspace-section-count">{loading ? "…" : emails.length + accounts.length}{!loading && errors.length > 0 ? "+" : ""}</span></h2>
    <div className="connections-toolbar">
      <label><span className="sr-only">Search connected accounts</span><input type="search" placeholder="Search accounts or brands" value={query} onChange={event => setQuery(event.target.value)}/></label>
      <label><span className="sr-only">Channel</span><select value={provider} onChange={event => {setProvider(event.target.value); setMail(null);}}><option value="all">All channels</option><option value="email">Email</option>{Object.entries(channelNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>
      <button type="button" disabled={loading} onClick={() => { setMail(null); setLoading(true); setRefresh(value => value + 1); }}>Refresh</button>
      {(!initialBrand || manage) && <button className="add-connection" type="button" aria-haspopup="dialog" onClick={()=>showPicker()}><span aria-hidden="true">+</span> Add a connection</button>}
    </div>
    {errors.length > 0 && <p className="connections-error" role="alert">{errors.join(" ")}</p>}
    {loading&&<DataLoading label={hasRows?"Refreshing connections…":"Loading connections…"} compact={hasRows}/>}
    {(!loading||hasRows)&&<ConnectionTable onChanged={message=>{
      setFeedback(message);
      setMail(null);
      setLoading(true);
      setRefresh(n=>n+1);
    }} openMail={setMail} emails={emails} accounts={accounts} workspace={workspace} query={query} provider={provider} loading={loading} failedBrandIds={failedBrandIds.filter(id=>!initialBrand||id===initialBrand)}/>}
    {(!initialBrand || manage) && <dialog ref={picker} className="provider-picker" aria-labelledby="picker-title" onClose={()=>resetPicker(key=>key+1)}>
      <header>
        <h2 id="picker-title">Add a connection{selected && <small>{selected.name}</small>}</h2>
        <button type="button" aria-label="Close" onClick={()=>picker.current?.close()}>×</button>
      </header>
      <ConnectionCatalog tiktokConfigured={workspace?.tiktokConfigured} key={pickerKey+pickerGroup} initialGroup={pickerGroup} counts={counts} brandId={selected?.id} loading={loading}/>
    </dialog>}
    </section>
  </div>;
}
