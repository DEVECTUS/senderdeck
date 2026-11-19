import assert from "node:assert/strict";
import test from "node:test";
import { createPublishingWorkspaceRequests } from "../app/publishing/workspace-requests";
import { publishingAccessState } from "../app/publishing/access-state";

test("a missing or expired check is distinct from a rejected grant or a failed live check", () => {
  for (const validationState of ["missing", "expired", "grant_changed"]) {
    assert.equal(publishingAccessState({state:"blocked",blockers:["publishing_validation_required"],validationState}),"needs_check");
  }
  assert.equal(publishingAccessState({state:"blocked",blockers:["publishing_validation_required"],validationState:"failed"}),"blocked");
  assert.equal(publishingAccessState({state:"blocked",blockers:["missing_scope:pages_manage_posts","publishing_validation_required"],validationState:"missing"}),"blocked");
  assert.equal(publishingAccessState({state:"blocked",blockers:["publishing_grant_expired","publishing_validation_required"],validationState:"expired"}),"blocked");
  assert.equal(publishingAccessState({state:"ready",blockers:[],validationState:"current"}),"ready");
});

function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test("completed publishing validation wins over an older readiness response", async () => {
  const old = deferred<string>(), reads: string[] = [];
  const requests = createPublishingWorkspaceRequests(async brand => {
    reads.push(brand);
    return reads.length === 1 ? old.promise : "ready after validation";
  });
  requests.select("brand");
  const initial = requests.refresh("brand");
  const validated = await requests.run("brand", async () => ({ destinationVerified: true }));
  assert.equal(validated?.snapshot, "ready after validation");
  old.resolve("blocked before validation");
  assert.equal(await initial, null);
});

test("real validation failures refresh readiness and remain visible", async () => {
  const failure = new Error("Provider revoked access");
  const requests = createPublishingWorkspaceRequests(async () => "blocked after failed check");
  requests.select("brand");
  const outcome = await requests.run("brand", async () => { throw failure; });
  assert.equal(outcome?.actionError, failure);
  assert.equal(outcome?.snapshot, "blocked after failed check");
});

test("obsolete action results and errors cannot replace another brand or a newer refresh", async () => {
  const action = deferred<Record<string, unknown>>();
  const requests = createPublishingWorkspaceRequests(async brand => brand);
  requests.select("old");
  const pending = requests.run("old", () => action.promise);
  requests.select("new");
  assert.equal((await requests.refresh("new"))?.snapshot, "new");
  action.reject(new Error("Old connection failed"));
  assert.equal(await pending, null);
  const sameBrandAction = deferred<Record<string, unknown>>();
  const oldAction = requests.run("new", () => sameBrandAction.promise);
  await requests.refresh("new");
  sameBrandAction.resolve({ saved: true });
  assert.equal(await oldAction, null);
});

test("a failed post-action refresh does not return stale readiness or erase action errors", async () => {
  const refreshError = new Error("Read unavailable"), actionError = new Error("Validation failed");
  const requests = createPublishingWorkspaceRequests(async () => { throw refreshError; });
  requests.select("brand");
  const result = await requests.run("brand", async () => { throw actionError; });
  assert.equal(result?.actionError, actionError);
  assert.equal(result?.refreshError, refreshError);
  assert.equal(result && "snapshot" in result, false);
});

test("owner consent redirects do not perform an unnecessary readiness refresh", async () => {
  let reads = 0;
  const requests = createPublishingWorkspaceRequests(async () => { reads++; return "ready"; });
  requests.select("brand");
  const outcome = await requests.run("brand", async () => ({ authorizationUrl: "https://www.facebook.com/consent" }));
  assert.equal(outcome?.result?.authorizationUrl, "https://www.facebook.com/consent");
  assert.equal(reads, 0);
});
