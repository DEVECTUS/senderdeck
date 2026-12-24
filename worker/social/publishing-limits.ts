import type { Env } from "../env";
import type { Brand } from "./model";

// Match the authenticated SenderDeck principal, never a client-supplied email or mailbox.
export function uncappedOwner(env:Env, user:string, brand:Brand) {
  return !!user && user === env.SOCIAL_UNCAPPED_OWNER_ID && brand.role === "owner";
}

// Migration 0014 constrains slot to 1–5. Preserve those rows and store larger ordinals separately.
export function slotPair(slot:number):[number,number] {
  return slot>5 ? [1,slot] : [slot,0];
}
export function itemSlot(row:{extra_slot?:number;slot?:number}) {
  return row.extra_slot || row.slot || 1;
}
