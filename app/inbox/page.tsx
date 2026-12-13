import type { Metadata } from "next";
import WorkspaceNav from "../WorkspaceNav";
import { requireSenderDeckUser } from "../senderdeck-auth";
import Inbox from "./Inbox";
export const dynamic = "force-dynamic";
export const metadata: Metadata = {title:"Social inbox | SenderDeck",description:"Review messages, video comments and replies across your connected brands."};
export default async function InboxPage({searchParams}:{searchParams:Promise<{brand?:string}>}) {
  const query = await searchParams;
  const brand = typeof query.brand === "string" ? query.brand : "";
  const user=await requireSenderDeckUser(brand ? "/inbox?brand="+encodeURIComponent(brand) : "/inbox");
  return <main className="workspace-page inbox-page"><WorkspaceNav email={user.email} source={user.authSource} active="inbox"/><Inbox key={brand} initialBrand={brand}/></main>;
}
