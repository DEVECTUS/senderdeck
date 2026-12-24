"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import BrandIcon from "./BrandIcon";
import DataLoading from "./DataLoading";
import { loadAccountOverview } from "./account-overview-data";

export default function BrandSummary() {
  const [data, setData] = useState<Awaited<ReturnType<typeof loadAccountOverview>> | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void loadAccountOverview(controller.signal).then(result => {
      if (!controller.signal.aborted) setData(result);
    });
    return () => controller.abort();
  }, []);

  if (!data) return <DataLoading label="Loading overview…" compact/>;
  const {workspace, accounts, emails, socialComplete, emailAvailable} = data;
  if (!workspace || !socialComplete || !emailAvailable) return <p role="alert">
    Account totals unavailable. <Link href="/accounts">View connections →</Link>
  </p>;
  const counts = new Map<string, number>();
  for (const account of [...accounts, ...emails]) {
    const key = account.brand?.id ?? "unassigned";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const total = accounts.length + emails.length;
  const unassigned = counts.get("unassigned");
  return <section className="brand-summary" aria-label="Brand summary">
    <h2><strong>{workspace.brands.length}</strong> {workspace.brands.length === 1 ? "brand" : "brands"}
      <span aria-hidden="true">·</span><strong>{total}</strong> {total === 1 ? "account" : "accounts"}
    </h2>
    {workspace.brands.map(brand => {
      const count = counts.get(brand.id) ?? 0;
      return <Link key={brand.id} href={"/accounts?brand="+encodeURIComponent(brand.id)} prefetch={false}>
        <BrandIcon brand={brand} allAccounts={accounts}/>
        <span>{brand.name}</span><small>{count} {count === 1 ? "account" : "accounts"}</small>
        <span aria-hidden="true">→</span>
      </Link>;
    })}
    {unassigned && <Link href="/accounts?brand=unassigned">Unassigned email<small>{unassigned}</small><span aria-hidden="true">→</span></Link>}
    {!workspace.brands.length && <Link href="/accounts">Manage connections →</Link>}
  </section>;
}
