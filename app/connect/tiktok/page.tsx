import WorkspaceNav from "../../WorkspaceNav";
import { requireSenderDeckUser } from "../../senderdeck-auth";
import BrandPicker from "./BrandPicker";

export const dynamic="force-dynamic";
const statuses = new Map(Object.entries({
  setup:"TikTok setup required. The app owner must configure approved Accounts API access.",
  expired:"This connection attempt expired. Start again.",
  cancelled:"TikTok authorisation was cancelled.",
  token:"TikTok could not authorise this connection.",
  profile:"TikTok profile access was denied.",
  assigned:"This account belongs to another brand.",
  save:"The account could not be saved.",
  connected:"Account connected."
}));
export default async function TikTokPage({searchParams}:{searchParams:Promise<{brand?:string;connection?:string}>}) {
  const query=await searchParams;
  const user=await requireSenderDeckUser("/connect/tiktok");
  return <main className="workspace-page"><WorkspaceNav email={user.email} source={user.authSource} active="accounts"/><section className="youtube-connect"><a href="/inbox">← Social inbox</a><h1>Connect TikTok</h1><p>Comments on your videos · Read-only</p>{query.connection && <p role="status">{statuses.get(query.connection)}</p>}<BrandPicker initialBrand={query.brand || ""}/></section></main>;
}
