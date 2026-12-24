"use client";
import { useEffect, useRef, useState } from "react";
import type { EmailConnection, SocialConnection } from "./account-overview-data";
import { socialRequest } from "./inbox/inbox-data";
import PublishingAccess from "./PublishingAccess";
import ProviderIcon from "./ProviderIcon";

type Connection = EmailConnection | SocialConnection;
type Settings = { enabled?:boolean; intervalMinutes?:number };

export function setupLink(account:Connection) {
  const brand = account.brand;
  if ("email" in account) {
    const params = new URLSearchParams({label:account.label || account.email});
    if (brand && ["owner","admin"].includes(brand.role || "")) params.set("brand", brand.id);
    return ["google","microsoft"].includes(account.provider) ? `/oauth/${account.provider}/start?${params}` : null;
  }
  const query = "brand="+encodeURIComponent(account.brand.id);
  switch(account.provider) {
    case "facebook": case "instagram": case "whatsapp": return `/connect/meta?provider=${account.provider}&${query}`;
    case "youtube": case "tiktok": return `/connect/${account.provider}?${query}`;
    case "linkedin": return "/publishing?"+query;
    default: return null;
  }
}

export default function ConnectionDialog({account,name,channel,brand,status,close,saved}:{
  account:Connection; name:string; channel:string; brand:string; status:string;
  close:()=>void; saved:(message:string)=>void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [view,setView] = useState<"actions"|"configure"|"pause"|"disconnect">("actions");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [settings,setSettings] = useState<Settings>();
  const mail = "email" in account;
  const canEdit = mail || ["owner","admin"].includes(account.brand.role || "");
  const monitor = !mail && !account.paused && ["facebook","instagram","whatsapp"].includes(account.provider);
  const url = setupLink(account);
  const scope = {brandId:account.brand?.id, accountId:account.id};
  useEffect(()=>{
    const dialog = ref.current!;
    dialog.showModal();
    return ()=>dialog.close();
  },[]);

  async function run(task:()=>Promise<void>) {
    setError("");
    setBusy(true);
    try { await task(); }
    catch(e) { setError(e instanceof Error ? e.message : "Could not update connection."); }
    finally { setBusy(false); }
  }
  async function updateMail(body:Record<string,unknown>, method="PATCH") {
    const response = await fetch("/api/accounts",{method,headers:{"content-type":"application/json"},
      body:JSON.stringify({accountId:account.id,...body}),signal:AbortSignal.timeout(45000)});
    if (!response.ok) throw new Error((await response.json()).error || "Could not update mailbox.");
  }
  function social<T>(action:string, args:Record<string,unknown>={}) {
    return socialRequest<T>(action,{...scope,...args},new AbortController().signal);
  }
  function togglePause() {
    void run(async()=>{
      const paused = !account.paused;
      if (mail) await updateMail({paused});
      else await social("social_account_pause",{paused});
      saved(name+(paused ? " paused." : " resumed."));
    });
  }
  function configure() {
    setError("");
    setView("configure");
    if (!monitor || settings) return;
    void run(async()=>{
      const result = await socialRequest<{accounts:{id:string; monitoring?:Settings}[]}>(
        "social_account_list",{brandId:scope.brandId},new AbortController().signal);
      const current = result.accounts.find(item=>item.id===account.id);
      if (!current) throw new Error("Refresh connections and try again.");
      setSettings(current.monitoring || {});
    });
  }
  return <dialog ref={ref} className="provider-picker connection-dialog" aria-labelledby="manage-title"
    onCancel={event=>{event.preventDefault(); if(!busy) close();}}>
    <header>
      <ProviderIcon provider={account.provider} size={26}/>
      <h2 id="manage-title">{name}<small>{channel} · {brand}</small></h2>
      <button type="button" disabled={busy} aria-label="Close" onClick={close}>×</button>
    </header>
    <fieldset disabled={busy}>
      {mail && name!==account.email && <small>{account.email}</small>}
      <small>{status}</small>
      {status==="Message access off" && <small>In Instagram, open Message controls → Connected tools and enable Allow access to messages.</small>}
      {!canEdit ? <p>Only brand admins can change this connection.</p> : view==="actions" ? <>
        {!mail && ["facebook","instagram","linkedin"].includes(account.provider) &&
          <PublishingAccess brandId={account.brand.id} accountId={account.id} provider={account.provider}
            paused={!!account.paused} run={run} saved={saved}/>}
        <button className="main-action" onClick={configure}>Reconfigure</button>
        {!mail && account.provider!=="linkedin" && !account.paused &&
          <button onClick={()=>void run(async()=>{
            await social("social_account_validate");
            saved("Access rechecked. See the updated status for "+name+".");
          })}>Recheck access</button>}
        <button onClick={()=>account.paused ? togglePause() : setView("pause")}>{account.paused?"Resume":"Pause"}</button>
        <button className="remove" onClick={()=>setView("disconnect")}>Disconnect</button>
      </> : <>
        {view==="configure" && <>
          {url && <a className="main-action" href={url}>{account.provider==="linkedin"?"Publishing settings":"Reconnect with "+channel}</a>}
          {mail && <form onSubmit={event=>{
            event.preventDefault();
            const label = String(new FormData(event.currentTarget).get("label")).trim();
            void run(async()=>{await updateMail({label}); saved("Mailbox renamed.");});
          }}>
            <label>Mailbox name<input name="label" required maxLength={80} defaultValue={name}/></label>
            <button>Save name</button>
          </form>}
          {monitor && settings && <form onSubmit={event=>{
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            const enabled = fields.has("enabled");
            void run(async()=>{
              const result = await social<{active:boolean}>("social_monitor_configure",{enabled,intervalMinutes:Number(fields.get("minutes"))});
              saved(enabled && !result.active ? "Monitoring saved but inactive. Check provider access." : "Monitoring preference saved.");
            });
          }}>
            <label><input type="checkbox" name="enabled" defaultChecked={settings.enabled}/> Request monitoring</label>
            <label>Interval (minutes)<input type="number" min={10} max={1440} name="minutes" required defaultValue={settings.intervalMinutes||10}/></label>
            <button>Save monitoring</button>
          </form>}
        </>}
        {view==="pause" && <>
          <p>Stop SenderDeck requests and keep the connection?{!mail && " Messages received while paused may be missed."}</p>
          <button onClick={togglePause}>Confirm pause</button>
        </>}
        {view==="disconnect" && <>
          <p>{mail ? "Remove this mailbox and its SenderDeck sign-in? Make sure you have another way to sign in." : "Disconnect this account and delete its stored conversations from SenderDeck?"}</p>
          <button className="remove" onClick={()=>void run(async()=>{
            if (mail) await updateMail({confirmed:true},"DELETE");
            else await social("social_account_disconnect",{confirmed:true});
            saved(name+" disconnected.");
          })}>Confirm disconnect</button>
        </>}
        <button onClick={()=>{setView("actions");setError("");}}>Back</button>
      </>}
      {busy && <small role="status">Working…</small>}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  </dialog>;
}
