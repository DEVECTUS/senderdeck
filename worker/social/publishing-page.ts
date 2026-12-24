import { HttpError } from "../auth";
import { sha256Base64Url } from "../crypto";
import { graph, MetaProviderError, GRAPH_VERSION } from "./meta";
import { safeUrl } from "./publishing-model";

const collections = {
  published_posts:"id,message,created_time,permalink_url",
  scheduled_posts:"id,message,created_time,scheduled_publish_time",
  promotable_posts:"id,message,created_time,is_published",
  videos:"id,title,description,created_time,published,status,permalink_url",
};
type Edge=keyof typeof collections;
type Row=Record<string,unknown>;
type Candidate={edge:Edge;id:string;time:string;url:string|null;caption:string;title:string;status:string};
// A current, exact all-writer ledger explicitly includes private drafts.
// It cannot replace missing public history, videos, schedules or partial pages.
export function blockingGaps(coverage:{edge:string;gap:string|null;pages:number}[],ledger:boolean){
  return coverage.filter(c=>c.gap&&!(ledger&&c.edge==="promotable_posts"&&c.pages===0&&c.gap==="graph_100"));
}
export function normalPageText(value:string){return value.normalize("NFKC").toLowerCase().replace(/\s+/g," ").trim();}
export function sameText(c:Candidate,key:string,title:string,caption:string){
  const text=normalPageText(c.caption);
  return !!(caption && text===normalPageText(caption) || title && [c.title,c.caption.split(/\r?\n/)[0]].some(s=>normalPageText(s)===normalPageText(title)) ||
    key && (text.includes(key)||c.title.includes(key)));
}
async function collect(token:string,asset:string,source:string,edge:Edge){
  const path=asset+"/"+edge;
  const params:Record<string,string>={fields:collections[edge],limit:"100"};
  if(edge==="published_posts")params.since=String(Date.parse(source+"T00:00:00Z")/1000-43200);
  if(edge==="promotable_posts")params.is_published="false";
  const seen=new Set<string>(),rows:Candidate[]=[];
  let pages=0,next=path,gap:string|null=null;
  try{
    while(next){
      if(pages>=10||seen.has(next)){gap="pagination_incomplete";break;}
      seen.add(next);
      let data;
      try {data=await graph(token,next,pages?{}:params);}
      catch(error){
        if(edge!=="promotable_posts"||pages||!(error instanceof MetaProviderError)||error.providerCode!==100)throw error;
        // Some Page configurations reject server-side filtering. Inspect the flag on every row instead.
        data=await graph(token,next,{fields:collections[edge],limit:"100"});
      }
      pages++;
      if(!Array.isArray(data.data)){gap="collection_missing";break;}
      for(const r of data.data as Row[]){
        const rawTime=String(r.scheduled_publish_time||r.created_time||"");
        const time=/^\d{10}$/.test(rawTime)?new Date(Number(rawTime)*1000).toISOString():rawTime;
        if(typeof r.id!=="string"||!/^\d+(_\d+)?$/.test(r.id)||!Number.isFinite(Date.parse(time))||
           (r.id.includes("_")&&!r.id.startsWith(asset+"_"))){gap="invalid_identity_or_time";continue;}
        if(edge==="promotable_posts"){
          if(r.is_published===true)continue;
          if(r.is_published!==false)gap="publication_state_missing";
        }
        const processing=(r.status as Row|undefined)?.video_status;
        const status=edge==="videos"?(r.published===true&&processing==="ready"?"published":r.published===false?"unpublished":"processing_or_unknown"):
          edge==="published_posts"?"published":edge==="scheduled_posts"?"scheduled":"unpublished";
        rows.push({edge,id:r.id,time,status,url:safeUrl(r.permalink_url,"facebook_feed"),
          caption:String(r.message??r.description??""),title:String(r.title??"")});
      }
      next=(data.paging as {next?:string})?.next??"";
      if(next){
        const url=new URL(next);
        if(url.origin!=="https://graph.facebook.com"||url.pathname!=="/"+GRAPH_VERSION+"/"+path){
          gap="pagination_scope_changed";break;
        }
      }
    }
  }catch(e){gap=e instanceof MetaProviderError?"graph_"+e.providerCode:"read_failed";}
  return {edge,pages,gap,rows};
}
export async function pageSnapshot(token:string,asset:string,source:string,ownUpload?:string|null){
  if(!/^\d+$/.test(asset))throw new HttpError(409,"Invalid Page identity.");
  const results=await Promise.all((Object.keys(collections) as Edge[]).map(edge=>collect(token,asset,source,edge)));
  if(ownUpload)for(const result of results)if(result.edge==="videos")result.rows=result.rows.filter(r=>r.id!==ownUpload||r.status==="published");
  const coverage=results.map(({edge,pages,gap,rows})=>({edge,pages,gap,count:rows.length}));
  const rows=results.flatMap(r=>r.rows).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const digest=await sha256Base64Url(JSON.stringify([asset,source,coverage.map(c=>[c.edge,c.gap]),rows]));
  return {rows,coverage,digest};
}
