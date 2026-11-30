import type { Metadata } from "next";
import WorkspaceNav from "../../WorkspaceNav";
import { requireSenderDeckUser } from "../../senderdeck-auth";
import YouTubeConnection from "./YouTubeConnection";
export const dynamic="force-dynamic";
export const metadata:Metadata={title:"Connect YouTube | SenderDeck"};
export default async function YouTubePage({searchParams}:{searchParams:Promise<{brand?:string;grant?:string;connection?:string}>}) {
  const query=await searchParams;
  const retained=new URLSearchParams();for(const key of ["brand","grant","connection"] as const)if(typeof query[key]==="string")retained.set(key,query[key]!);
  const user=await requireSenderDeckUser(`/connect/youtube${retained.size?`?${retained}`:""}`);
  return <main className="workspace-page"><WorkspaceNav email={user.email} source={user.authSource} active="accounts"/><YouTubeConnection key={retained.toString()} initialBrand={typeof query.brand==="string"?query.brand:""} grantId={typeof query.grant==="string"?query.grant:""} connection={typeof query.connection==="string"?query.connection:""}/></main>;
}
