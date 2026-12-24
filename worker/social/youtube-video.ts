import { HttpError } from "../auth";
import { decrypt, encrypt, sha256Base64Url } from "../crypto";
import type { Env } from "../env";
import { accountFor, admins, audit, json, str, type SocialAccount, type Thread } from "./model";
import { requirePublishing } from "./publishing-model";
import { api, canManage, cursor, resume, youtubeToken } from "./youtube";

type Channel={id:string;contentDetails?:{relatedPlaylists?:{uploads?:string}}};
type Video={id:string;snippet:{title:string;channelId:string;publishedAt:string};status:{privacyStatus:string;uploadStatus:string;publishAt?:string};statistics?:{viewCount?:string;likeCount?:string;commentCount?:string}};
async function identity(env:Env,account:SocialAccount){
  const token=await youtubeToken(env,account);
  const page=await api<Channel>(token,"channels",{part:"contentDetails",mine:"true",maxResults:"50"});
  if(page.nextPageToken || page.items.length!==1 || page.items[0].id!==account.asset_id)
    throw new HttpError(403,"Reconnect only the selected YouTube channel.");
  return {token,uploads:page.items[0].contentDetails?.relatedPlaylists?.uploads};
}
async function videos(token:string,account:SocialAccount,ids:string[]){
  if(!ids.length)return [];
  if(ids.some(id=>!/^[-\w]{11}$/.test(id)))throw new HttpError(400,"Invalid video ID.");
  const page=await api<Video>(token,"videos",{part:"snippet,status,statistics",id:ids.join(",")});
  return page.items.map(v=>{
    if(!ids.includes(v.id)||v.snippet.channelId!==account.asset_id)throw new HttpError(403,"Video belongs to another channel.");
    return {id:v.id,title:v.snippet.title,visibility:v.status.privacyStatus,processing:v.status.uploadStatus,
      scheduled:v.status.publishAt,views:v.statistics?.viewCount,likes:v.statistics?.likeCount,comments:v.statistics?.commentCount,
      url:"https://www.youtube.com/watch?v="+v.id};
  });
}
export async function youtubeVideos(env:Env,account:SocialAccount,value?:string,videoId?:string){
  const {token,uploads}=await identity(env,account);
  if(videoId)return {videos:await videos(token,account,[videoId]),nextCursor:null,contentIsUntrusted:true};
  if(!uploads)throw new HttpError(409,"YouTube did not return an uploads playlist.");
  const pageToken=await resume(env,account,"uploads",value);
  const page=await api<{contentDetails:{videoId:string}}>(token,"playlistItems",{part:"contentDetails",playlistId:uploads,maxResults:"25",...(pageToken?{pageToken}:{})});
  const result=await videos(token,account,page.items.map(i=>i.contentDetails.videoId));
  return {videos:result,unavailable:page.items.length-result.length,nextCursor:await cursor(env,account,"uploads",page.nextPageToken),
    canUpload:canManage(account)&&env.SOCIAL_PUBLISH_ENABLED==="true"&&!json<{publishingDisabled?:boolean}>(account.monitoring).publishingDisabled,contentIsUntrusted:true};
}

export async function youtubeReply(env:Env,account:SocialAccount,thread:Thread,text:string){
  if(!canManage(account)||thread.kind!=="comment"||!thread.target)throw new HttpError(403,"YouTube reply access required.");
  const {token}=await identity(env,account);
  const response=await fetch("https://www.googleapis.com/youtube/v3/comments?part=snippet",{method:"POST",redirect:"manual",
    headers:{authorization:"Bearer "+token,"content-type":"application/json"},signal:AbortSignal.timeout(20000),
    body:JSON.stringify({snippet:{parentId:thread.target,textOriginal:text}})});
  if(!response.ok)throw new HttpError(502,"YouTube reply unconfirmed.");
  const result=await response.json() as {id?:string;snippet?:{parentId:string;authorChannelId?:{value:string}}};
  if(!result.id||result.snippet?.parentId!==thread.target||result.snippet.authorChannelId?.value!==account.asset_id)
    throw new HttpError(502,"YouTube reply unconfirmed.");
  return {id:result.id};
}

type Session={kind:"youtube-upload";url:string;account:string;grant:string;user:string;size:number;mime:string;offset:number;expires:number;publishAt?:string};
const chunkSize=8*1024*1024;
export function metadata(a:Record<string,unknown>){
  const title=str(a.title,"video title",100),description=a.description;
  if(typeof description!=="string"||new TextEncoder().encode(description).length>5000||/[<>]/.test(title+description))
    throw new HttpError(400,"Remove angle brackets and keep the description under 5,000 bytes.");
  if(!["private","public","unlisted"].includes(String(a.visibility))||typeof a.visibility!=="string"||
    typeof a.kids!=="boolean"||typeof a.synthetic!=="boolean"||a.confirmed!==true)
    throw new HttpError(400,"Confirm visibility, audience and altered content.");
  const publishAt=a.publishAt;
  if(publishAt!==undefined&&(a.visibility!=="private"||typeof publishAt!=="string"||!(Date.parse(publishAt)>Date.now())))
    throw new HttpError(400,"Schedule a private video for a future time.");
  return {snippet:{title,description},status:{privacyStatus:a.visibility,selfDeclaredMadeForKids:a.kids,containsSyntheticMedia:a.synthetic,
    ...(typeof publishAt==="string"?{publishAt:new Date(publishAt).toISOString()}:{})}};
}
export async function youtubeUpload(env:Env,user:string,request:Request,a?:Record<string,unknown>){
  requirePublishing(env);
  const params=new URL(request.url).searchParams;
  const {account}=await accountFor(env,user,str(params.get("brand"),"brand"),str(params.get("account"),"account"),admins);
  if(!canManage(account)||account.status!=="connected"||account.asset_id!==params.get("channel")||json<{publishingDisabled?:boolean}>(account.monitoring).publishingDisabled)
    throw new HttpError(403,"Reconnect this channel with publishing access or enable publishing.");
  const grant=await sha256Base64Url(JSON.stringify([account.brand_id,account.asset_id,account.user_token,account.permissions]));
  const seal=(s:Session)=>encrypt(JSON.stringify(s),env.TOKEN_ENCRYPTION_KEY);
  if(a){
    const data=metadata(a),size=a.size,mime=str(a.mime,"video type",80);
    if(typeof size!=="number"||!Number.isSafeInteger(size)||size<=0||size>256*1024**3||!/^video\/[\w.+-]+$/.test(mime))
      throw new HttpError(400,"Choose a supported video file up to 256 GiB.");
    const {token}=await identity(env,account);
    const init=await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status&notifySubscribers=false",{
      method:"POST",redirect:"manual",headers:{authorization:"Bearer "+token,"content-type":"application/json","x-upload-content-length":String(size),"x-upload-content-type":mime},
      body:JSON.stringify(data),signal:AbortSignal.timeout(25000)});
    const url=init.headers.get("location");
    if(!init.ok||!url||!/^https:\/\/(www|youtube)\.googleapis\.com\/upload\/youtube\/v3\/videos\?/.test(url))
      throw new HttpError(502,"YouTube declined the upload session. Check consent, quota and video settings.");
    await audit(env,account.brand_id,user,"youtube_upload_started",account.id,data.status.privacyStatus);
    return {chunkSize,session:await seal({kind:"youtube-upload",user,account:account.id,grant,size,mime,url,offset:0,expires:Date.now()+86400000,publishAt:data.status.publishAt})};
  }
  let s:Session;
  try{s=json(await decrypt(request.headers.get("x-upload-session")||"",env.TOKEN_ENCRYPTION_KEY));}
  catch{throw new HttpError(400,"Invalid upload session.");}
  if(s.kind!=="youtube-upload"||s.account!==account.id||s.user!==user||s.grant!==grant||s.expires<Date.now()||
     (s.publishAt&&Date.parse(s.publishAt)<=Date.now()))throw new HttpError(409,"Upload or schedule expired, or channel changed.");
  const length=Math.min(chunkSize,s.size-s.offset),end=s.offset+length;
  if(Number(request.headers.get("content-length"))!==length)throw new HttpError(400,"Incorrect video chunk size.");
  const bytes=await request.arrayBuffer();
  if(bytes.byteLength!==length)throw new HttpError(400,"Incomplete video chunk.");
  const token=end===s.size?(await identity(env,account)).token:await youtubeToken(env,account);
  const response=await fetch(s.url,{method:"PUT",redirect:"manual",headers:{authorization:"Bearer "+token,"content-type":s.mime,
    "content-range":"bytes "+s.offset+"-"+(end-1)+"/"+s.size},body:bytes,signal:AbortSignal.timeout(90000)});
  if(response.status===308&&end<s.size&&response.headers.get("range")==="bytes=0-"+(end-1))
    return {session:await seal({...s,offset:end})};
  if(!response.ok||end!==s.size)throw new HttpError(502,"Upload unconfirmed. Check YouTube Studio before retrying.");
  const result=await response.json() as Video;
  if(!/^[-\w]{11}$/.test(result.id)||result.snippet?.channelId!==account.asset_id)throw new HttpError(502,"Video identity unconfirmed. Check YouTube Studio.");
  await audit(env,account.brand_id,user,"youtube_upload_received",account.id,result.id);
  const video=await videos(token,account,[result.id]).then(rows=>rows[0]).catch(()=>undefined);
  return {id:result.id,video};
}
