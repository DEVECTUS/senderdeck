import { HttpError } from "../auth";

export const MAX_VIDEO_BYTES = 12 * 1024 * 1024;
function invalid(): never {
  throw new HttpError(400,"Use a complete vertical 9:16 MP4 with H.264 and AAC, 3–60 seconds.");
}

// Inspect bounded ISO BMFF boxes. Do not search raw payloads for codec signatures.
export function videoSize(bytes:Uint8Array) {
  if (bytes.length > MAX_VIDEO_BYTES) invalid();
  const view = new DataView(bytes.buffer,bytes.byteOffset,bytes.length);
  const u32 = (i:number)=>view.getUint32(i);
  const tag = (i:number)=>String.fromCharCode(...bytes.subarray(i,i+4));
  type Box={kind:string,start:number,end:number};
  let budget=4096;
  function children(parent:Box, skip=0) {
    const list:Box[]=[];
    for(let p=parent.start+skip;p<parent.end;) {
      if(--budget<0 || p+8>parent.end) invalid();
      const len=u32(p);
      if(len<8 || p+len>parent.end) invalid();
      list.push({kind:tag(p+4),start:p+8,end:p+len});
      p+=len;
    }
    return list;
  }
  function one(list:Box[],kind:string,min=0) {
    const found=list.filter(b=>b.kind===kind);
    if(found.length!==1 || found[0].end-found[0].start<min) invalid();
    return found[0];
  }
  const root=children({start:0,end:bytes.length,kind:"root"});
  one(root,"ftyp",8);one(root,"mdat",32);
  const movie=children(one(root,"moov"));
  let width=0,height=0,audio=false;
  for (const track of movie.filter(b=>b.kind==="trak")) {
    const mdia=children(one(children(track),"mdia"));
    const kind=tag(one(mdia,"hdlr",12).start+8);
    const header=one(mdia,"mdhd",20).start;
    if(bytes[header]!==0) invalid();
    const seconds=u32(header+16)/u32(header+12);
    if(!Number.isFinite(seconds)||seconds<3||seconds>60) invalid();
    const table=children(one(children(one(mdia,"minf")),"stbl"));
    const desc=one(table,"stsd",8);
    const entries=children(desc,8);
    if(entries.length!==1||u32(desc.start+4)!==1) invalid();
    if(kind==="vide"&&!width){
      const entry=one(entries,"avc1",78);
      one(children(entry,78),"avcC",7);
      width=view.getUint16(entry.start+24);height=view.getUint16(entry.start+26);
      if(width<540||width>1080||width*16!==height*9) invalid();
    }else if(kind==="soun"&&!audio){
      one(children(one(entries,"mp4a",28),28),"esds",8);audio=true;
    }else invalid();
  }
  if(!audio||!width)invalid();
  return {width,height};
}
