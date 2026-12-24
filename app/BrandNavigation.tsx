"use client";
import Link from "next/link";
import { useEffect, useState } from "react";

export function selectWorkspaceBrand(brand:string) {
  const url = new URL(location.href);
  if (brand) url.searchParams.set("brand",brand);
  else url.searchParams.delete("brand");
  for (const key of ["account","grant","metaGrant","linkedinGrant","connection"]) url.searchParams.delete(key);
  history.replaceState(history.state,"",url);
  window.dispatchEvent(new Event("senderdeck-brand"));
}

export default function BrandNavigation({active}:{active:string}) {
  const [brand,setBrand]=useState("");
  useEffect(()=>{
    function update(){
      const id=new URLSearchParams(location.search).get("brand");
      setBrand(id && id!=="unassigned" ? id : "");
    }
    update();
    window.addEventListener("senderdeck-brand",update);
    window.addEventListener("popstate",update);
    return ()=>{
      window.removeEventListener("senderdeck-brand",update);
      window.removeEventListener("popstate",update);
    };
  },[active]);
  const suffix=brand ? "?brand="+encodeURIComponent(brand) : "";
  const links=[
    ["overview","/","Overview"],["accounts","/accounts"+suffix,"Connections"],
    ["inbox","/inbox"+suffix,"Social inbox"],["conversations","/conversations"+suffix,"Conversations"],
    ["publishing","/publishing"+suffix,"Publishing"],["settings","/settings","Email settings"]
  ];
  return <div className="workspace-links">{links.map(([key,href,name])=>
    <Link prefetch={false} key={key} href={href} aria-current={active===key?"page":undefined}>{name}</Link>
  )}</div>;
}
