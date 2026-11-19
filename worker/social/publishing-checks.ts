import type { Env } from "../env";
import type { SocialAccount } from "./model";
import { fingerprint, type PublishChannel } from "./publishing-model";

export const publishingValidationLifetime = 900000;

export function publishingCheckState(check: { fingerprint: string; evidence: string; checked_at: number; expires_at: number } | null, currentFingerprint: string, at = Date.now()) {
  if (!check) return "missing";
  if (check.checked_at > at) return "invalid_timestamp";
  if (check.expires_at <= at) return "expired";
  if (check.fingerprint !== currentFingerprint) return "grant_changed";
  try { return JSON.parse(check.evidence).verified === true ? "current" : "failed"; }
  catch { return "failed"; }
}

export async function storePublishingCheck(env: Env, account: SocialAccount, channel: PublishChannel, evidence: object, lifetime = 300000) {
  const at = Date.now();
  await env.DB.prepare("INSERT INTO social_publish_checks (id,account_id,channel,fingerprint,evidence,checked_at,expires_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(account_id,channel) DO UPDATE SET fingerprint=excluded.fingerprint,evidence=excluded.evidence,checked_at=excluded.checked_at,expires_at=excluded.expires_at")
    .bind(`${account.id}:${channel}`, account.id, channel, await fingerprint(account), JSON.stringify({ verified: true, ...evidence }), at, at + lifetime).run();
}
