"use client";
import { useEffect, useState, type FormEvent } from "react";
import { socialRequest } from "../../inbox/inbox-data";

type Account={id:string;asset_id:string;name:string;provider:string;paused?:number;permissions:string[]};
type Video={id:string;title:string;visibility:string;processing:string;scheduled?:string;url:string;views?:string;likes?:string;comments?:string};
type Page={videos:Video[];nextCursor:string|null;canUpload:boolean;unavailable:number};
type Upload={session?:string;chunkSize?:number;video?:Video;id?:string;error?:string};
const message=(e:unknown)=>e instanceof Error?e.message:"YouTube request failed.";
function VideoRow({video:v}:{video:Video}){
  return <article><a href={v.url} target="_blank" rel="noreferrer">{v.title||v.id} ↗</a>
    <small>{v.visibility} · {v.processing}{v.scheduled?" · Scheduled "+new Date(v.scheduled).toLocaleString():""}</small>
    <small>{v.views??"–"} views · {v.likes??"–"} likes · {v.comments??"–"} comments</small></article>;
}
export default function YouTubeLibrary({brandId}:{brandId:string}){
  const [accounts,setAccounts]=useState<Account[]>([]),[selected,select]=useState(""),[error,fail]=useState(""),[busy,lock]=useState(false);
  useEffect(()=>{
    const c=new AbortController();
    socialRequest<{accounts:Account[]}>("social_account_list",{brandId},c.signal).then(r=>{
      const rows=r.accounts.filter(a=>a.provider==="youtube");
      setAccounts(rows);
      const channel=new URLSearchParams(location.search).get("channel");
      select(rows.find(a=>a.asset_id===channel)?.id||rows[0]?.id||"");
    }).catch(e=>{if(!c.signal.aborted)fail(message(e));});
    return ()=>c.abort();
  },[brandId]);
  const account=accounts.find(a=>a.id===selected);
  if(error)return <p role="alert">{error}</p>;
  if(!account)return null;
  return <section className="yt-library">
    <label>Connected channel<select disabled={busy} value={selected} onChange={e=>select(e.target.value)}>{accounts.map(a=><option key={a.id} value={a.id}>{a.name} · {a.asset_id}</option>)}</select></label>
    {account.paused?<p>Paused · Resume in Connections</p>:<Channel key={selected} {...{brandId,account,lock,busy}}/>}
  </section>;
}
function Channel({brandId,account,lock,busy}:{brandId:string;account:Account;lock:(v:boolean)=>void;busy:boolean}){
  const [page,setPage]=useState<Page>(),[error,fail]=useState(""),[revision,refresh]=useState(0),[progress,setProgress]=useState(""),[receipt,save]=useState<Video>(),[schedule,setSchedule]=useState(false);
  const [cursor,more]=useState("");
  useEffect(()=>{
    const c=new AbortController();
    fail("");setPage(undefined);
    socialRequest<Page>("social_youtube_videos",{brandId,accountId:account.id,cursor},c.signal)
      .then(p=>{if(!c.signal.aborted)setPage(p);}).catch(e=>{if(!c.signal.aborted)fail(message(e));});
    return ()=>c.abort();
  },[brandId,account.id,cursor,revision]);
  async function upload(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const form=e.currentTarget,d=new FormData(form),file=d.get("video") as File;
    const visibility=d.get("visibility"),title=String(d.get("title")).trim();
    const when=schedule?new Date(String(d.get("when"))):undefined;
    if(!file.type.startsWith("video/")||!file.size)return fail("Choose a video file.");
    if(when&&!(when.getTime()>Date.now()))return fail("Choose a future time.");
    if(!confirm(["Upload to "+account.name+" ("+account.asset_id+")?",file.name,title,d.get("description"),when?"Publish publicly on "+when.toLocaleString():visibility,"Made for kids · "+d.get("kids"),"Altered or synthetic · "+d.get("synthetic")].join("\n")))return;
    lock(true);fail("");save(undefined);setProgress("Starting upload…");
    const url="/api/social/youtube/upload?"+new URLSearchParams({brand:brandId,account:account.id,channel:account.asset_id});
    async function post(body:BodyInit,session?:string){
      const response=await fetch(url,{method:"POST",body,headers:session?{"content-type":"application/octet-stream","x-upload-session":session}:{"content-type":"application/json"}});
      const result=await response.json() as Upload;
      if(!response.ok)throw new Error(result.error||"Upload failed.");
      return result;
    }
    try{
      let result=await post(JSON.stringify({title,description:d.get("description"),visibility:schedule?"private":visibility,publishAt:when?.toISOString(),
        kids:d.get("kids")==="yes",synthetic:d.get("synthetic")==="yes",confirmed:true,size:file.size,mime:file.type}));
      const size=result.chunkSize;
      if(!size)throw new Error("Missing upload settings.");
      for(let offset=0;offset<file.size;offset+=size){
        if(!result.session)throw new Error("Missing upload session.");
        setProgress("Uploading "+Math.floor(offset/file.size*100)+"% · Keep this page open");
        result=await post(file.slice(offset,offset+size),result.session);
      }
      if(!result.id)throw new Error("Missing video ID.");
      save(result.video);setProgress("Upload received · "+result.id+(result.video?"":" · Status unverified. Check YouTube Studio."));
      form.reset();setSchedule(false);more("");refresh(n=>n+1);
    }catch(e){setProgress("");fail(message(e)+" Check YouTube Studio before uploading again.");}
    finally{lock(false);}
  }
  return <>
    <p role="status">{progress}</p>{receipt&&<VideoRow video={receipt}/>}
    {error&&<p className="inbox-error" role="alert">{error}</p>}
    {!page&&!error&&<p>Checking videos…</p>}
    {page?.canUpload?<details><summary>Upload or schedule a video</summary>
      <form onSubmit={upload}><fieldset disabled={busy}>
        <label>Video<input type="file" required accept="video/*" name="video"/></label>
        <label>Title<input required name="title" maxLength={100}/></label>
        <label>Description<textarea name="description" rows={4} maxLength={5000}/></label>
        <label>Visibility<select name="visibility" onChange={e=>setSchedule(e.target.value==="schedule")}><option value="private">Private</option><option value="unlisted">Unlisted</option><option value="public">Public</option><option value="schedule">Schedule public release</option></select></label>
        {schedule&&<label>Publish in local time ({Intl.DateTimeFormat().resolvedOptions().timeZone})<input type="datetime-local" name="when" required/></label>}
        <label>Made for kids?<select required name="kids"><option value="">Choose audience</option><option value="yes">Yes</option><option value="no">No</option></select></label>
        <label>Realistic altered or synthetic content?<select required name="synthetic"><option value="">Choose disclosure</option><option value="yes">Yes</option><option value="no">No</option></select></label>
        <small>Subscriber notifications are off. By uploading, you agree to the <a href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">YouTube Terms of Service</a>.</small>
        <button>Review upload</button>
      </fieldset></form></details>:page&&<p>{account.permissions.some(s=>s.endsWith("/youtube.force-ssl"))?"Publishing unavailable · Check hosting and connection settings":"Read-only · Reconnect below to publish or reply"}</p>}
    <h2>Channel videos</h2>
    {page?.videos.map(v=><VideoRow key={v.id} video={v}/>)}
    {page&&!page.videos.length&&<p>No videos returned.</p>}
    {!!page?.unavailable&&<p>{page.unavailable} unavailable</p>}
    <button type="button" className="secondary" disabled={busy} onClick={()=>{more("");refresh(n=>n+1);}}>Refresh latest</button>
    {page?.nextCursor&&<button type="button" disabled={busy} onClick={()=>more(page.nextCursor!)}>Older videos</button>}
  </>;
}
