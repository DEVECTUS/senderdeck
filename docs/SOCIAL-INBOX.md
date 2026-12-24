# Social inbox and YouTube

30 November 2026.

## Reviewing conversations

Open **Social inbox** in the main navigation. It defaults to all brands the current user can access. Filter by brand, channel, account, message/comment type or loaded text. Select a thread to read the available history. **Account checks** shows provider limits and failures for each account separately. **Load next page** retrieves another page from that exact account and type; **Load more comments and replies** continues the selected thread. Refresh clears the current results and checks connections again.

The inbox uses authenticated account APIs and real provider reads. Synthetic browser-QA fixtures are kept only in a local temporary preview server and are not included in the deployment. Search covers loaded previews and opened message text; it does not search unread provider messages. Facebook and Instagram comment discovery lists posts/media with previews; full history needs a thread read. Confirmed empty post previews are hidden from the thread list. Provider access, ad coverage and history limits remain explicit.

The screen reads data. Facebook/Instagram reply preparation stays in the existing brand workspace with unchanged approval requirements. YouTube defaults to read-only. With management consent, open Conversations, check comments and review the published thread. Acknowledge limited history before saving a reply to the top-level comment. The existing brand rules, exact revision approval and hosting send switch apply. Use YouTube Studio for moderation. Paused connections are never queried.

## Connecting YouTube

1. The application owner enables **YouTube Data API v3** in the Google Cloud project containing the existing Google OAuth client.
2. YouTube reuses the existing registered Google redirect URI `https://senderdeck.devectus.com.au/oauth/google/callback`. Purpose-prefixed one-use state routes YouTube separately from Gmail. No new redirect URI is needed; preserve existing Gmail and sign-in registrations.
3. Configure `https://www.googleapis.com/auth/youtube.readonly` for the YouTube consent flow and satisfy Google's testing/verification requirements. Existing Gmail consent does not authorise a YouTube channel. No Google settings were changed as part of the inbox code implementation.
4. In SenderDeck, open **Social inbox → Connect YouTube**, choose a brand, and continue with Google using the identity or Brand Account that owns the channel. Only customer owners/admins can connect channels.
5. Choose the returned authorised channel. The server verifies live channel membership and refuses to transfer a channel belonging to another brand. Refresh Social inbox to load its published video comments.

For uploads and replies add `https://www.googleapis.com/auth/youtube.force-ssl` to the Google consent configuration and choose **Upload, publish and reply** before continuing with Google. The default remains read-only and existing grants do not gain management access automatically. YouTube consent is separate from email and Gmail scopes and credentials are unchanged. The flow uses browser-bound, owner-bound one-use state and PKCE. Short-lived grants and tokens are encrypted using the existing encryption key. The refresh token uses the existing private `user_token` column and is excluded from account responses. Existing grant tables are reused, so this release adds no database migration. Stored thread snapshots follow the brand's existing retention policy. YouTube is read on demand; this release adds no unattended monitoring.

Published video comments and replies are supported. Held comments, spam, community posts, live chat and direct messages are excluded. Pagination and quota errors remain visible.

## Validation and release

- Build and typecheck passed; 28 rendered-page tests and 357 unit tests passed.
- Dedicated tests cover all-brand discovery, partial failures, independent cursors, paused/aborted requests, filters, thread identity collisions, OAuth browser/owner binding and PKCE, insufficient consent, channel ownership, token refresh, cursor scope, read-only send barriers and cross-origin writes.
- Native Windows browser QA could not complete because browser control could not reliably identify the browser URL. The local synthetic preview was reachable; no interactive visual verification is claimed.
- The production deployment must preserve the existing public site audience and all existing runtime secrets. Source and archive are prepared together by the Sites workflow helper. Real-data checks use the existing SenderDeck connector and authenticated browser, without changing brand policies or provider permissions.
- Rollback uses the previously deployed saved Site version. No new schema migration needs rollback. Do not revoke existing account grants to roll back the interface.

References: [comment thread listing](https://developers.google.com/youtube/data/reference/rest/v3/commentThreads/list), [reply listing](https://developers.google.com/youtube/data/reference/rest/v3/comments/list), [channel membership](https://developers.google.com/youtube/data/reference/rest/v3/channels/list), [Google web-server OAuth](https://developers.google.com/identity/protocols/oauth2/web-server).


## Loading and compact status update — 30 November 2026

Ready brands now publish results while slower brand discovery continues. A shared four-slot queue starts the next feed as soon as a slot becomes free. Known failed connections and freshly unavailable capabilities show a short status and an explicit retry instead of repeating expensive automatic access checks. Concurrent checks of the same saved credentials share one in-flight validation within an isolate. Comment previews use up to three parallel reads under the existing provider time/request budget. Individual browser requests have a 45-second timeout. No history cache or browser storage of customer messages was added.

Account filter options include platform, account/handle and brand. Account checks are collapsed by default and use compact rows with platform/account, short status and actions. Diagnostic coverage and error text sits behind Details; numeric pause flags never render as stray zeroes. Thread coverage details are also collapsed.

The YouTube redirect mismatch is corrected by reusing the existing registered Google callback with purpose-prefixed, browser/owner-bound one-use state and PKCE. The legacy YouTube callback remains recognised only for an already-issued matching state; newly started connections use the registered callback. No provider-console permissions or credentials were changed.

## YouTube verification follow-up — 30 November 2026

Production logs confirm Google returned a YouTube-scoped authorisation code, followed by a failed callback. The previous callback catch discarded the cause. This update retains the verified brand and reports safe failure categories for browser/state, token exchange, scope, API enablement, channel discovery and storage. Logs contain only stage, category and HTTP status; OAuth codes, cookies, provider bodies and tokens are excluded. The connection screen now keeps coverage/setup details collapsed.

Automated checks establish error routing and credential isolation only. A successful live YouTube account connection and comment read remain unverified: the computer-use service returns service_info timeout, preventing the signed-in consent flow. Do not describe the YouTube integration as working until that live workflow succeeds. Rollback uses saved Site version 91; no schema or runtime secret changes.


## TikTok account setup

Check My Apps first. For a new app or added TikTok Accounts permissions, complete the access application in the [Accounts API guide](https://business-api.tiktok.com/portal/docs?id=1737565048641538) before submitting the request.

In the TikTok for Business developer app, request Accounts API access for owned-account profile, video and comment reads. Register `https://senderdeck.devectus.com.au/oauth/social/tiktok/callback` as the account-holder redirect. In the SenderDeck hosting environment, set `TIKTOK_APP_ID`, `TIKTOK_APP_SECRET` and `TIKTOK_ACCOUNT_AUTH_URL` (the account-holder authorisation URL generated for that app, including its approved permissions). Store the secret in hosting secret settings.

Keep the app ID as text. The connector checks the generated URL against the app ID and callback. By default it requests only `user.info.basic`, `user.info.username`, `video.list` and `comment.list`. It omits bundled analytics permissions. [Video publishing](SOCIAL-PUBLISHING.md#tiktok-video-publishing) requires separate approval and consent. Sites applies environment changes on the next deployment.

Until setup is complete, Connections shows **Sign-in unavailable** and the inbox hides the TikTok button. After deployment, a brand administrator should confirm the intended brand, complete TikTok consent and verify the account identity and comments on an owned video.

From **Social inbox → Connect TikTok**, a brand owner or admin chooses the brand and authorises the TikTok identity. Confirm the handle and a known comment on an owned video in the inbox. Open that video thread for more comments. A pause stops reads. Reconnect when the access token expires. Posting, replying, profile edits and direct messages are unavailable in this release.
