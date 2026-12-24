import type { SocialConnection } from "./account-overview-data";
import { socialRequest } from "./inbox/inbox-data";

export function dueForCheck(account: SocialConnection, now: number) {
  const c = account.capabilities;
  return ["facebook", "instagram"].includes(account.provider)
    && ["owner", "admin"].includes(account.brand.role ?? "")
    && !account.paused && account.status === "connected"
    && (!account.expires_at || account.expires_at > now)
    && (c.validationState === "stale"
      || (c.validationState === "current" && !!c.validationFreshUntil && c.validationFreshUntil <= now));
}

// Keep a separate queue per directory snapshot. A manual refresh replaces the
// snapshot, so a late background result cannot undo a pause or reconnection.
export function connectionChecks(accounts: SocialConnection[], signal: AbortSignal,
  update: (previous: SocialConnection, next: SocialConnection) => void, request = socialRequest) {
  const rows = [...accounts];
  const pending = new Set<number>();
  const retryAfter = new Map<number, number>();
  async function check(index: number, row: SocialConnection) {
    pending.add(index);
    const checking = { ...row, checking: true };
    update(row, checking);
    try {
      const result = await request<SocialConnection & {brand_id: string}>("social_account_validate",
        { brandId: row.brand.id, accountId: row.id, staleOnly: true }, signal);
      if (result.id !== row.id || result.brand_id !== row.brand.id || result.provider !== row.provider
        || result.asset_id !== row.asset_id || !result.capabilities) throw new Error("Connection changed");
      const { status, paused, expires_at, capabilities } = result;
      rows[index] = { ...row, checkFailed: false, status, paused, expires_at, capabilities };
    } catch {
      rows[index] = { ...row, checkFailed: true };
    } finally {
      pending.delete(index);
      retryAfter.set(index, Date.now() + 300_000);
      if (!signal.aborted) update(checking, rows[index]);
    }
  }
  return async function run(brand: string, visible: () => boolean) {
    const now = Date.now();
    async function worker() {
      while (!signal.aborted && visible() && pending.size < 2) {
        const index = rows.findIndex((row, i) => (!brand || row.brand.id === brand)
          && !pending.has(i) && (retryAfter.get(i) ?? 0) <= now && dueForCheck(row, now));
        if (index === -1) return;
        await check(index, rows[index]);
      }
    }
    await Promise.all([worker(), worker()]);
  };
}
