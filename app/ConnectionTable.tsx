import { useState } from "react";
import ConnectionDialog from "./ConnectionDialog";
import ProviderIcon from "./ProviderIcon";
import type { EmailConnection, OverviewWorkspace, SocialConnection } from "./account-overview-data";

export const channelNames: Record<string, string> = { google: "Google", microsoft: "Microsoft", facebook: "Facebook", instagram: "Instagram", tiktok:"TikTok", youtube: "YouTube", whatsapp: "WhatsApp", linkedin: "LinkedIn" };

export function connectionStatus(account: { checking?: boolean; checkFailed?: boolean; status: string; provider: string; paused?: number; expires_at?: number | null; capabilities: { messages?: string; comments?: string; needsValidation?: boolean; lastValidatedAt?: number | null; validationState?: string; messageCheck?: string; messageBlockers?: string[] } }) {
  if (["revoked", "expired", "pending_authorization"].includes(account.status) || account.capabilities.validationState === "token_expired" || !!account.expires_at && account.expires_at <= Date.now()) return { label: "Reconnect", tone: "error" };
  if (account.status === "validation_failed") return { label: "Validation failed", tone: "error" };
  if (account.status === "limited") return { label: "Limited access", tone: "warning" };
  if (account.status !== "connected") return { label: account.status === "disconnected" ? "Disconnected" : "Needs check", tone: "warning" };
  if (account.checking) return { label: "Checking…", tone: "pending" };
  if (account.checkFailed) return { label: "Check failed", tone: "warning" };
  if (account.capabilities.needsValidation === true) return { label: "Needs validation", tone: "warning" };
  if (account.capabilities.comments === "available" && account.capabilities.messages === "unavailable") {
    if (account.capabilities.messageCheck === "no_sample") return { label: "Connected", tone: "ok" };
    if (account.capabilities.messageCheck === "disabled") return { label: "Message access off", tone: "warning" };
    if (account.capabilities.messageCheck === "denied") return { label: "Messages blocked", tone: "warning" };
  }
  const required = account.provider === "whatsapp" ? [account.capabilities.messages] : ["youtube","tiktok"].includes(account.provider) ? [account.capabilities.comments] : [account.capabilities.messages, account.capabilities.comments];
  if (required.every(value => value === "available")) return { label: "Connected", tone: "ok" };
  if (required.every(value => value === "unavailable")) return { label: "Access unavailable", tone: "error" };
  return { label: required.some(value => value === "available") ? "Limited access" : "Needs check", tone: "warning" };
}

export function connectionDetails(account: Parameters<typeof connectionStatus>[0]) {
  if (account.paused) return "Connection paused. SenderDeck requests and enquiry processing are blocked. The provider connection is retained. Resume from Manage.";
  const status = connectionStatus(account);
  const last = account.capabilities.lastValidatedAt;
  const checked = typeof last === "number" && Number.isFinite(last) && last > 0
    ? ` Last checked ${new Intl.DateTimeFormat("en-AU", {dateStyle:"medium", timeStyle:"short", timeZone:"Australia/Sydney"}).format(last)} (Sydney).` : "";
  const scopeLimit = account.capabilities.messageBlockers?.some(reason => reason.startsWith("missing_scope:")) ? " Provider permission is missing; review account diagnostics." : "";
  if (account.checking) return "Checking access…";
  if (account.checkFailed) return "Could not verify access. Retry in Manage.";
  if (status.label === "Needs validation") return `The live access check is missing or out of date; this does not mean the account was disconnected. Open Manage and choose Recheck access.${checked}${scopeLimit}`;
  if (status.label === "Reconnect") return `The saved authorisation needs attention. Review this account before reconnecting.${checked}`;
  if (status.label === "Validation failed") return `The latest validation request failed. Review account diagnostics and recheck this account.${checked}`;
  if (status.label === "Connected" && account.capabilities.messageCheck === "no_sample") return "Comments available. No messages to verify.";
  if (status.label === "Message access off") return "Enable Allow access to messages in Instagram’s Connected tools.";
  if (status.label === "Messages blocked") return "Meta denied message access. Comments available.";
  return `Messages: ${account.capabilities.messages || "unverified"}; comments: ${account.provider === "whatsapp" ? "not applicable" : account.capabilities.comments || "unverified"}.${checked}${scopeLimit}`;
}

export default function ConnectionTable({ emails, accounts, workspace, query = "", provider = "all", loading = false, failedBrandIds = [], openMail, onChanged }: {
  onChanged?: (message:string)=>void;
  openMail?: (mail: EmailConnection) => void; emails: EmailConnection[]; accounts: SocialConnection[]; workspace: OverviewWorkspace | null; query?: string; provider?: string; loading?: boolean; failedBrandIds?: string[];
}) {
  const [selected, setSelected] = useState(()=>{
    const id=typeof window==="undefined"?null:new URLSearchParams(location.search).get("manage");
    return id?"social:"+id:"";
  });
  function closeDialog(){
    setSelected("");
    const url=new URL(location.href);
    if(url.searchParams.has("manage")){
      for(const key of ["manage","metaGrant","connection"])url.searchParams.delete(key);
      history.replaceState(history.state,"",url);
    }
  }
  const needle = query.trim().toLowerCase();
  const rows = [
    ...emails.map(account => ({ account, mail: account, key: `email:${account.id}`, provider: account.provider, name: account.label || account.email, detail: account.email, brand: account.brand?.name || (failedBrandIds.length || !workspace ? "Unknown" : "Unassigned"), customer: "", health: "", search: account.senderIdentities?.map(identity => identity.email).join(" ") || "", status: account.paused ? { label: "Paused", tone: "warning" } : account.provider === "google" && !account.senderIdentities && !account.senderDiscoveryError ? { label: "Checking…", tone: "warning" } : account.senderDiscoveryError ? { label: "Needs attention", tone: "warning" } : { label: "Connected", tone: "ok" }, title: account.paused ? "Connection paused. Resume in Manage to allow SenderDeck requests. Provider connection retained." : account.senderDiscoveryError || "Mailbox linked. Live provider access is checked when used." })),
    ...accounts.map(account => ({ account, mail: undefined, key: `social:${account.id}`, provider: account.provider, name: account.name, detail: "", brand: account.brand.name, customer: workspace?.customers.find(customer => customer.id === account.brand.customer_id)?.name || "", health: account.paused ? connectionStatus(account).label : "", search: account.asset_id, status: account.paused ? { label: "Paused", tone: "warning" } : connectionStatus(account), title: connectionDetails(account) })),
  ].filter(row => (provider === "all" || (provider === "email" && !!row.mail) || row.provider === provider) && `${row.name} ${row.detail} ${row.provider} ${channelNames[row.provider] || ""} ${row.brand} ${row.customer} ${row.search}`.toLowerCase().includes(needle));
  const active = rows.find(row=>row.key===selected);
  const failedBrands = workspace?.brands.filter(brand => failedBrandIds.includes(brand.id) && `${brand.name} ${workspace.customers.find(customer => customer.id === brand.customer_id)?.name || ""}`.toLowerCase().includes(needle)) || [];
  return <div className="connections-table-wrap"><table className="connections-table" aria-label="Connected accounts">
    <thead><tr><th scope="col">Account</th><th scope="col">Channel</th><th scope="col">Brand</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
    <tbody>
      {rows.map(row => <tr key={row.key}>
        <td><strong>{row.name}</strong>{row.detail && row.detail !== row.name && <small>{row.detail}</small>}</td>
        <td><span className="provider-label"><ProviderIcon provider={row.provider} size={18}/>{channelNames[row.provider] || row.provider}</span></td>
        <td>{row.brand}{row.customer && row.customer !== row.brand && <small>{row.customer}</small>}</td>
        <td><span className={`connection-state ${row.status.tone}`} title={row.title}>{row.status.label}</span>{row.health && <small>{row.health}</small>}{row.status.label === "Needs validation" && <small><button className="brand-read" aria-haspopup="dialog" onClick={()=>setSelected(row.key)}>Recheck access</button></small>}</td>
        <td>{openMail && row.mail && !row.mail.paused && <button className="brand-read" onClick={() => openMail(row.mail!)}>Read</button>} <button type="button" aria-haspopup="dialog" className="brand-read manage-connection" disabled={loading} onClick={()=>setSelected(row.key)} aria-label={`Manage ${row.name}${row.brand !== "—" ? ` for ${row.brand}` : ""}`}>Manage</button></td>
      </tr>)}
      {failedBrands.map(brand => <tr key={`failed:${brand.id}`}><td>Accounts not loaded</td><td>—</td><td>{brand.name}</td><td><span className="connection-state error">Unavailable</span></td><td><button className="brand-read" disabled={loading} onClick={()=>onChanged?.("")}>Retry</button></td></tr>)}
      {!rows.length && !failedBrands.length && <tr><td colSpan={5} className="connections-empty">{loading ? "Loading connections…" : query || provider !== "all" ? "No matching connections." : "No connections loaded."}</td></tr>}
    </tbody>
  </table>
    {active && <ConnectionDialog key={active.key} account={active.account} name={active.name}
      channel={channelNames[active.provider] || active.provider} brand={active.brand}
      status={active.status.label} close={closeDialog} saved={message=>{
        closeDialog();
        onChanged?.(message);
      }}/>}
  </div>;
}
