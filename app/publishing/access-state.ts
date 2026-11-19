export function publishingAccessState(account: { state: string; blockers: string[]; validationState?: string }) {
  return account.state === "blocked" && account.validationState !== "failed" &&
    account.blockers.length === 1 && account.blockers[0] === "publishing_validation_required"
    ? "needs_check" : account.state;
}
