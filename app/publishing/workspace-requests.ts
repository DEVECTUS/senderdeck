// Coordinate reads and actions together so an older read cannot undo a
// completed validation or reconnect. Failed actions still refresh real state.
type Outcome<Snapshot, Result = Record<string, unknown>> = {
  snapshot?: Snapshot; refreshError?: unknown; result?: Result; actionError?: unknown;
};
export function createPublishingWorkspaceRequests<Snapshot>(read: (brandId: string) => Promise<Snapshot>) {
  let selected = "", revision = 0;
  function begin(brandId: string) {
    if (!brandId || selected !== brandId) return null;
    const ticket = ++revision;
    return () => selected === brandId && revision === ticket;
  }
  async function refresh(brandId: string, current: () => boolean): Promise<Outcome<Snapshot> | null> {
    try {
      const snapshot = await read(brandId);
      return current() ? { snapshot } : null;
    } catch (refreshError) {
      return current() ? { refreshError } : null;
    }
  }
  return {
    select(brandId: string) { selected = brandId; revision++; },
    async refresh(brandId: string) {
      const current = begin(brandId);
      return current ? refresh(brandId, current) : null;
    },
    async run<Result extends Record<string, unknown>>(brandId: string, action: () => Promise<Result>): Promise<Outcome<Snapshot, Result> | null> {
      const current = begin(brandId);
      if (!current) return null;
      let result: Result | undefined, actionError: unknown;
      try { result = await action(); } catch (error) { actionError = error; }
      if (!current()) return null;
      if (typeof result?.authorizationUrl === "string") return { result, actionError };
      const refreshed = await refresh(brandId, current);
      return refreshed ? { ...refreshed, result, actionError } : null;
    },
  };
}
