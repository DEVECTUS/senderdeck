# Connection pause

Implemented 25 November 2026. Local implementation; no hosted database migration or deployment performed.

## Behaviour and controls

- Email: **Email settings → Pause connection / Resume connection**. The authenticated mailbox owner can also PATCH `/api/accounts` with `{ "accountId": "…", "paused": true }`, or call MCP `account_pause`. Use `false` to resume.
- Social: **Connections → Manage → Pause connection / Resume connection**. Customer owners and admins can call `social_account_pause` with `brandId`, `accountId` and a boolean `paused`.
- Lists retain paused accounts, their IDs, credentials and history. Pause is independent of provider status and token expiry. Social provider health remains visible below the Paused badge.
- Account requests fail with a clear pause error. Mailbox searches across multiple accounts return the paused account's error alongside results from other accounts. Listing and connection management remain available. Email sender discovery does not contact the provider while paused.
- Social enquiry ingestion and reconciliation stop. Events already queued when processed during a pause are acknowledged and discarded without creating enquiries. Signed provider webhooks receive HTTP success to avoid retry storms. WhatsApp security/offboarding events are still processed.
- Monitoring preferences remain saved; monitoring readiness reports inactive during pause. Normal retention and deletion rules still apply. Work already underway when Pause is selected may finish.
- Resume restores access subject to existing permissions, validation and provider credentials. It does not claim to backfill missed messages. Review the provider inbox after resuming, especially for WhatsApp, where missed webhooks may be unrecoverable.
- Pause does not change provider message delivery, send automatic rejection replies, revoke provider permissions, or disable SenderDeck sign-in.

## Release order and recovery

1. Apply `drizzle/0013_connection_pause.sql` through the existing database migration process before deploying the application. It adds `paused` to both account tables, defaulting to zero. Existing accounts remain active.
2. Deploy the application containing the pause controls, API/MCP handlers, and ingestion guards together. Refresh MCP tool discovery for the two additional tools.
3. Verify Pause, a rejected account request, retained credentials/history, and Resume using a synthetic test connection. Verify a different active connection remains usable. Check both the all-connections table and the account's management view.

The migration is additive; leave its columns in place when recovering an earlier application build. Earlier builds ignore pause flags and therefore do not enforce pauses. Do not roll back to an earlier build while depending on pause to block connection access; retain the guarded build or explicitly disconnect affected accounts under the normal authorised workflow. No rollback or reconnection was executed during local verification.

## Verification

- TypeScript typecheck passed.
- Production build and 27 rendered-page tests passed, including initial URL context for Meta recovery, WhatsApp grants/phone numbers and the Connections tab.
- 341 unit tests passed against the full migration chain, including owner/tenant isolation, invalid pause values, credential/history retention, resume, MCP request rejection, paused provider-call suppression, queued and new social events, WhatsApp events, monitoring readiness, publishing blockers, and separate provider-health rendering.
- Existing OAuth and retirement fixtures now specify mailbox columns explicitly so new defaulted columns do not break fixture insertion.
- Repository lint passes with zero errors and zero warnings after the accompanying lifecycle and unused-code cleanup. URL context is supplied as initial page state, selection changes clear dependent state before child rendering, and Meta refs update after commit. Late brand-response guards remain in place. Local provider marks use unoptimised Next images to retain existing static asset delivery.
- Local test logs: `C:\Temp\Codex\senderdeck-connection-pause-tests.log`, `C:\Temp\Codex\senderdeck-pause-unit.log`, `C:\Temp\Codex\senderdeck-pause-rendered.log`, and the final full verification run `C:\Temp\Codex\senderdeck-lint-fix-tests.log`. This file retains the verification summary independently of those temporary logs.

No live customer messages, provider settings, or production records were changed.
