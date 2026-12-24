import type { Metadata } from "next";
import AccountOverview from "../AccountOverview";
import WorkspaceNav from "../WorkspaceNav";
import { requireSenderDeckUser } from "../senderdeck-auth";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Connections | SenderDeck" };
export default async function AccountsPage({searchParams}:{searchParams:Promise<{brand?:string;mailbox?:string}>}) {
  const query = await searchParams;
  const brand = typeof query.brand === "string" ? query.brand : "";
  const user = await requireSenderDeckUser(brand ? "/accounts?brand="+encodeURIComponent(brand) : "/accounts");
  return <main className="workspace-page"><WorkspaceNav source={user.authSource} email={user.email} active="accounts" /><header className="workspace-heading"><div><h1>Connections</h1></div></header><AccountOverview key={brand} initialBrand={brand} mailboxId={typeof query.mailbox==="string"?query.mailbox:""} /></main>;
}
