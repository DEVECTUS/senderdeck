"use client";
import {useEffect,useRef,useState} from "react";
import {socialRequest} from "../../inbox/inbox-data";

type Account={id:string;assetId:string;name:string};
type Result={state:string;postId?:string};
const messages:Record<string,string>={
  processing:"TikTok is processing the video. Check again in a few minutes.",
  unknown:"Publication is unconfirmed. Check TikTok before trying again.",
  failed:"TikTok reported that publication failed.",
  existing:"This video was already submitted. Check its status."
};

export default function TikTokVideo({brandId}:{brandId:string}) {
  const [accounts,setAccounts]=useState<Account[]>([]);
  const [accountId,select]=useState("");
  const [file,choose]=useState<File>();
  const [preview,show]=useState("");
  const [message,report]=useState("");
  const [busy,setBusy]=useState(false);
  const [sent,setSent]=useState(false);
  const session=useRef<AbortController|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    session.current=controller;
    socialRequest<{accounts:Account[]}>("social_tiktok_video",{brandId,operation:"accounts"},controller.signal)
      .then(data=>setAccounts(data.accounts)).catch(()=>{if(!controller.signal.aborted)report("Could not load TikTok publishing accounts.");});
    return ()=>controller.abort();
  },[brandId]);
  useEffect(()=>{
    if(!file)return;
    const url=URL.createObjectURL(file);
    show(url);
    return ()=>URL.revokeObjectURL(url);
  },[file]);
  const account=accounts.find(a=>a.id===accountId);
  async function submit(form:FormData,check:boolean){
    if(!file || !account || busy)return;
    setBusy(true);
    const signal=session.current!.signal;
    const request=<T,>(action:string,args:Record<string,unknown>)=>socialRequest<T>(action,{brandId,...args},signal);
    try {
      if(file.size>12582912 || file.type!=="video/mp4")throw new Error("Choose an MP4 up to 12 MiB.");
      const bytes=new Uint8Array(await file.arrayBuffer());
      const sha256=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
      const target={accountId,assetId:account.assetId,sha256};
      let result:Result;
      if(check)result=await request<Result>("social_tiktok_video",{...target,operation:"status"});
      else {
        const {mediaId,chunkBytes,chunks}=await request<{mediaId:string;chunkBytes:number;chunks:number}>("social_publish_media_prepare",{mime:file.type,bytes:file.size,sha256});
        for(let ordinal=0;ordinal<chunks;ordinal++){
          report("Uploading video "+Math.floor(ordinal*100/chunks)+"%");
          const base64=btoa(String.fromCharCode(...bytes.subarray(ordinal*chunkBytes,(ordinal+1)*chunkBytes)));
          await request("social_publish_media_chunk",{mediaId,ordinal,base64});
        }
        await request("social_publish_media_complete",{mediaId});
        report("Submitting to TikTok…");
        setSent(true);
        result=await request<Result>("social_tiktok_video",{...target,operation:"publish",mediaId,caption:form.get("caption"),
          promotional:form.has("promotional"),comments:form.has("comments"),ai:form.has("ai"),confirmed:form.has("confirmed")});
      }
      report(result.state==="published"?"Published on TikTok · Post "+result.postId:messages[result.state]||messages.unknown);
    }catch(error){report(error instanceof Error?error.message:messages.unknown);}
    finally{setBusy(false);}
  }
  if(!accounts.length)return <p role="status">{message||"Connect with publishing enabled to post a video."}</p>;
  return <section><h2>Publish a TikTok video</h2>
    <form className="social-form" onSubmit={e=>{e.preventDefault();void submit(new FormData(e.currentTarget),false);}}>
      <fieldset disabled={busy}>
        <label>Destination<select required value={accountId} onChange={e=>{select(e.target.value);report("");setSent(false);}}>
          <option value="">Choose a TikTok account</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
        </select></label>
        <label>Vertical MP4 · 9:16, 3–60 seconds, up to 12 MiB<input type="file" accept="video/mp4" required onChange={e=>{choose(e.target.files?.[0]);show("");report("");setSent(false);}}/></label>
        {file && preview && account && <>
          <video controls playsInline src={preview} style={{maxHeight:340,maxWidth:"100%"}}/>
          <button type="button" onClick={()=>void submit(new FormData(),true)}>Check publication status</button>
          {!sent && <div key={accountId+preview}>
            <label>Caption<textarea name="caption" maxLength={2200}/></label>
            <label><input type="checkbox" name="comments"/> Allow comments</label>
            <label><input type="checkbox" name="promotional"/> Promotes my own business</label>
            <label><input type="checkbox" name="ai"/> AI-generated content</label>
            <p>Organic posts only. Paid partnerships are unsupported. Duet and Stitch are off.</p>
            <label><input required type="checkbox" name="confirmed"/> I have the rights to this video and music and approve publishing it publicly to {account.name}.</label>
            <button type="submit">Publish to TikTok</button>
          </div>}
        </>}
      </fieldset>
      <p role="status">{message}</p>
    </form>
  </section>;
}
