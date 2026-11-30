import type { Metadata } from "next";
import WorkspaceNav from "../WorkspaceNav";
import { requireSenderDeckUser } from "../senderdeck-auth";
import Inbox from "./Inbox";
export const dynamic = "force-dynamic";
export const metadata: Metadata = {title:"Social inbox | SenderDeck",description:"Review messages, video comments and replies across your connected brands."};
export default async function InboxPage() {
  const user=await requireSenderDeckUser("/inbox");
  return <main className="workspace-page inbox-page"><WorkspaceNav email={user.email} source={user.authSource} active="inbox"/><Inbox/></main>;
}
