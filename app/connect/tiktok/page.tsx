import ProviderIcon from "../../ProviderIcon";
import WorkspaceNav from "../../WorkspaceNav";
import { requireSenderDeckUser } from "../../senderdeck-auth";
import BrandPicker from "./BrandPicker";

export const dynamic="force-dynamic";
const statuses = new Map(Object.entries({
  expired:"This connection attempt expired. Start again.",
  cancelled:"TikTok authorisation was cancelled.",
  token:"TikTok could not authorise this connection.",
  permissions:"Reconnect and approve the requested access, or leave video publishing unchecked for comments only.",
  profile:"TikTok profile access was denied.",
  assigned:"This account belongs to another brand.",
  save:"The account could not be saved.",
  connected:"Account connected."
}));
export default async function TikTokPage({searchParams}:{searchParams:Promise<{brand?:string;connection?:string}>}) {
  const query=await searchParams;
  const suffix = typeof query.brand === "string" && query.brand ? "?brand="+encodeURIComponent(query.brand) : "";
  const user=await requireSenderDeckUser("/connect/tiktok"+suffix);
  return <main className="workspace-page"><WorkspaceNav email={user.email} source={user.authSource} active="accounts"/><section className="youtube-connect"><a href={"/accounts"+suffix}>← Connections</a><h1><ProviderIcon provider="tiktok" size={30}/> Connect TikTok</h1>{query.connection && statuses.has(query.connection) && <p role="status">{statuses.get(query.connection)}</p>}<BrandPicker initialBrand={query.brand || ""}/></section></main>;
}
