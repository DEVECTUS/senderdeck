"use client";
import { useEffect, useState } from "react";
import type { EmailConnection } from "./account-overview-data";
import type { MessageSummary } from "../worker/mail-types";

type MailPage = {messages:MessageSummary[]} | {subject:string;from:string;text:string};

export default function BrandMail({mail,close}:{mail:EmailConnection;close:()=>void}) {
  const [query,setQuery] = useState("");
  const [messageId,setMessageId] = useState("");
  const [page,setPage] = useState<MailPage>();
  const [error,setError] = useState("");
  const [refresh,setRefresh] = useState(0);
  useEffect(()=>{
    const controller = new AbortController();
    async function load() {
      const response = await fetch("/api/accounts", {
        method:"POST",headers:{"content-type":"application/json"},cache:"no-store",
        signal:controller.signal,
        body:JSON.stringify({action:messageId?"mail_read":"mail_list",accountId:mail.id,query,messageId})
      });
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (!controller.signal.aborted) setPage(result);
    }
    void load().catch(()=>{
      if (!controller.signal.aborted) setError("Could not read this mailbox. Check access in Email settings.");
    });
    return ()=>controller.abort();
  },[mail.id,query,messageId,refresh]);
  function show(id:string, search=query) {
    setPage(undefined);
    setError("");
    setMessageId(id);
    setQuery(search);
    setRefresh(n=>n+1);
  }
  return <section className="brand-mail" aria-label="Email inbox">
    <div className="brand-actions"><strong>{mail.email}</strong><button onClick={close}>Close</button></div>
    <form hidden={!!messageId} onSubmit={e=>{
      e.preventDefault();
      show("",String(new FormData(e.currentTarget).get("query")||"").trim());
    }}>
      <input type="search" name="query" aria-label="Search mailbox" placeholder="Search mailbox"/>
      <button>Search</button>
    </form>
    {messageId && <button onClick={()=>show("")}>← Back to messages</button>}
    {error ? <p role="alert">{error}</p> : !page ? <p role="status">Reading email…</p> :
      "messages" in page ? <>
        <small>{query?"Search results":"Latest inbox messages"} · Up to 10</small>
        {page.messages.map(m=><button className="brand-message" key={m.messageId} onClick={()=>show(m.messageId)}>
          <strong>{m.from}</strong><span>{m.subject || "(No subject)"}</span>
          <small>{m.receivedAt && new Date(m.receivedAt).toLocaleDateString("en-AU")}</small>
        </button>)}
        {!page.messages.length && <p>No messages found.</p>}
      </> : <article><h3>{page.subject}</h3><small>{page.from}</small><p>{page.text || "No plain text available."}</p></article>}
  </section>;
}
