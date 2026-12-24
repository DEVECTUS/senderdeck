"use client";

import ProviderIcon from "./ProviderIcon";
import DataLoading from "./DataLoading";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";

type Provider = "google" | "microsoft";

interface Account {
  id: string;
  provider: Provider;
  email: string;
  label: string;
  connectedAt: string;
  paused?: boolean;
  senderIdentities?: Array<{ email: string; isPrimary: boolean; isDefault: boolean }>;
  senderDiscoveryError?: string;
  signInEnabled?: boolean;
}

interface AccountResponse {
  accounts: Account[];
  limit: number;
  error?: string;
}

export default function AccountManager({ userEmail }: { userEmail: string }) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [limit, setLimit] = useState(10);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);

  const discovery = useRef<AbortController | null>(null);
  const loadAccounts = useCallback(async () => {
    discovery.current?.abort();
    const controller = new AbortController();
    discovery.current = controller;
    setLoading(true);
    try {
      const response = await fetch("/api/accounts?view=settings", { cache: "no-store", signal: controller.signal });
      const data = (await response.json()) as AccountResponse;
      if (!response.ok) throw new Error(data.error || "Could not load connected accounts.");
      setError(null);
      setAccounts(data.accounts);
      setLimit(data.limit);
      if (data.accounts.some(a => a.provider === "google" && !a.paused)) {
        void fetch("/api/accounts?view=senders", {cache:"no-store", signal:AbortSignal.any([controller.signal, AbortSignal.timeout(30000)])})
          .then(async response => {
            if (!response.ok) throw new Error();
            return (await response.json() as AccountResponse).accounts;
          })
          .catch(() => [] as Account[])
          .then(aliases => {
            if (controller.signal.aborted) return;
            setAccounts(current => current.map(account => {
              if (account.paused || account.provider !== "google") return account;
              const match = aliases.find(item => item.id === account.id && !item.paused);
              return { ...account, senderIdentities: match?.senderIdentities,
                senderDiscoveryError: match ? match.senderDiscoveryError : "Refresh to retry." };
            }));
          });
      }
    } catch (loadError) {
      if (controller.signal.aborted) return;
      setError(loadError instanceof Error ? loadError.message : "Could not load connected accounts.");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadAccounts(), 0);
    return () => { window.clearTimeout(timer); discovery.current?.abort(); };
  }, [loadAccounts]);

  useEffect(() => {
    if (loading || !accounts.length) return;
    const selected = accounts.find(account => location.hash === `#account-${encodeURIComponent(account.id)}`);
    if (selected) document.getElementById(`account-${selected.id}`)?.scrollIntoView({ block: "center" });
  }, [loading, accounts]);

  async function saveLabel(event: FormEvent, accountId: string) {
    event.preventDefault();
    setBusyId(accountId);
    setError(null);
    try {
      const response = await fetch("/api/accounts", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ accountId, label }),
      });
      const data = (await response.json()) as { account?: Account; error?: string };
      if (!response.ok || !data.account) throw new Error(data.error || "Could not rename account.");
      const updated = data.account;
      setAccounts((current) =>
        current.map((account) => (account.id === accountId ? { ...account, ...updated } : account)),
      );
      setEditingId(null);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not rename account.");
    } finally {
      setBusyId(null);
    }
  }

  async function togglePaused(account: Account) {
    setBusyId(account.id);
    setError(null);
    try {
      const response = await fetch("/api/accounts", {
        method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ accountId: account.id, paused: !account.paused }),
      });
      const data = await response.json() as { account?: Account; error?: string };
      if (!response.ok || !data.account) throw new Error(data.error || "Could not update connection.");
      const updated = data.account;
      setAccounts(current => current.map(item => item.id === account.id ? { ...item, ...updated } : item));
    } catch (error) { setError(error instanceof Error ? error.message : "Could not update connection."); }
    finally { setBusyId(null); }
  }

  async function disconnect(account: Account) {
    const confirmed = window.confirm(
      `Disconnect ${account.email}?\n\nThis removes its connection from SenderDeck. It does not delete any email.`,
    );
    if (!confirmed) return;

    setBusyId(account.id);
    setError(null);
    try {
      const response = await fetch("/api/accounts", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ accountId: account.id, confirmed: true }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not disconnect account.");
      setAccounts((current) => current.filter((item) => item.id !== account.id));
    } catch (disconnectError) {
      setError(
        disconnectError instanceof Error
          ? disconnectError.message
          : "Could not disconnect account.",
      );
    } finally {
      setBusyId(null);
    }
  }

  const atLimit = accounts.length >= limit;

  async function enableSignIn(account: Account) {
    if (!window.confirm(`Allow ${account.email} to sign in to this SenderDeck account and access all its connected mailboxes and workspaces?`)) return;
    setBusyId(account.id);
    setError(null);
    try {
      const response = await fetch("/api/accounts", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ accountId: account.id, enableSignIn: true, confirmed: true }),
      });
      const data = await response.json() as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not enable sign-in.");
      await loadAccounts();
    } catch (error) { setError(error instanceof Error ? error.message : "Could not enable sign-in."); }
    finally { setBusyId(null); }
  }

  return (
    <section className="connections" id="connections" aria-labelledby="connections-title" aria-busy={loading}>
      <div className="connections-heading">
        <div>

          <h2 id="connections-title">Connected email accounts</h2>
          <p className="connections-intro">
            {userEmail}
          </p>
        </div>
        <div className="connection-summary">
          <span className="account-count">{loading?"Loading…":`${accounts.length} / ${limit} connected`}</span>
          <button className="refresh-button" type="button" disabled={loading} onClick={() => void loadAccounts()}>
            Refresh list
          </button>
        </div>
      </div>

      {error ? (
        <div className="manager-error" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => void loadAccounts()}>Try again</button>
        </div>
      ) : null}

      {loading&&<DataLoading label={accounts.length?"Refreshing email accounts…":"Loading connected email accounts…"} compact={accounts.length>0}/>}
      {accounts.length ? (
        <div className="account-list">
          {accounts.map((account) => (
            <article className="account-card" id={`account-${account.id}`} key={account.id}>
              <div className={`provider-mark ${account.provider}`} aria-hidden="true">
                <ProviderIcon provider={account.provider} size={26}/>
              </div>
              <div className="account-identity">
                {editingId === account.id ? (
                  <form className="label-form" onSubmit={(event) => void saveLabel(event, account.id)}>
                    <label htmlFor={`label-${account.id}`}>Account label</label>
                    <div>
                      <input
                        id={`label-${account.id}`}
                        value={label}
                        maxLength={80}
                        required
                        autoFocus
                        onChange={(event) => setLabel(event.target.value)}
                      />
                      <button type="submit" disabled={busyId === account.id}>Save</button>
                      <button type="button" onClick={() => setEditingId(null)}>Cancel</button>
                    </div>
                  </form>
                ) : (
                  <>
                    <strong>{account.label}</strong>
                    {account.paused && <><span className="connection-state warning">Paused</span><small>SenderDeck requests are blocked. Your provider connection stays linked.</small></>}
                    <span>{account.email}</span>
                    <small>
                      Primary address · {account.provider === "google" ? "Google" : "Microsoft"} · Connected{" "}
                      {new Date(account.connectedAt).toLocaleDateString()}
                    </small>
                    {account.provider === "google" ? (
                      <details className="sender-aliases">
                        <summary>Sender aliases</summary>
                        {account.paused ? <p>Paused</p> : !account.senderIdentities && !account.senderDiscoveryError ? <p>Checking aliases…</p> : account.senderDiscoveryError ? (
                          <p role="status">Could not verify aliases: {account.senderDiscoveryError}</p>
                        ) : account.senderIdentities?.some((identity) => !identity.isPrimary) ? (
                          <ul>
                            {account.senderIdentities.filter((identity) => !identity.isPrimary).map((identity) => (
                              <li key={identity.email}>{identity.email}{identity.isDefault ? " · Gmail default" : ""}</li>
                            ))}
                          </ul>
                        ) : <p>No verified aliases found.</p>}
                      </details>
                    ) : null}
                  </>
                )}
              </div>
              {editingId !== account.id ? (
                <div className="account-actions">
                  <button type="button" disabled={busyId === account.id} onClick={() => void togglePaused(account)}>{account.paused ? "Resume connection" : "Pause connection"}</button>
                  {account.signInEnabled ? <span>Sign-in enabled</span> : <button type="button" disabled={busyId === account.id} onClick={() => void enableSignIn(account)}>Enable sign-in</button>}
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(account.id);
                      setLabel(account.label);
                    }}
                    disabled={busyId === account.id}
                  >
                    Rename
                  </button>
                  <button
                    className="danger-button"
                    type="button"
                    onClick={() => void disconnect(account)}
                    disabled={busyId === account.id}
                  >
                    Disconnect
                  </button>
                </div>
              ) : null}
            </article>
          ))}
        </div>
      ) : !loading&&!error ? (
        <div className="empty-accounts">
          <h3>No email accounts connected yet</h3>
          <p>Choose a provider below to connect your first account.</p>
        </div>
      ) : null}

      <div className="connect-another">
        <div>
          <h3>Connect another account</h3>
          <p>
            {atLimit
              ? "Disconnect an account before adding another."
              : "Choose a mailbox to connect."}
          </p>
        </div>
        <div className="actions">
          <a
            className={`provider-button${atLimit ? " disabled-link" : ""}`}
            href={atLimit ? undefined : "/oauth/google/start?label=Google account"}
            aria-disabled={atLimit}
          >
            <ProviderIcon provider="google"/> Connect Google
          </a>
          <a
            className={`provider-button${atLimit ? " disabled-link" : ""}`}
            href={atLimit ? undefined : "/oauth/microsoft/start?label=Microsoft account"}
            aria-disabled={atLimit}
          >
            <ProviderIcon provider="microsoft"/> Connect Microsoft
          </a>
        </div>
      </div>
    </section>
  );
}
