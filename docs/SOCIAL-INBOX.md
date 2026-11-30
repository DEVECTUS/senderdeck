# Social inbox and YouTube

30 November 2026.

## Reviewing conversations

Open **Social inbox** in the main navigation. It defaults to all brands the current user can access. Filter by brand, channel, account, message/comment type or loaded text. Select a thread to read the available history. **Account checks** shows provider limits and failures for each account separately. **Load next page** retrieves another page from that exact account and type; **Load more comments and replies** continues the selected thread. Refresh clears the current results and checks connections again.

The inbox uses authenticated account APIs and real provider reads. Synthetic browser-QA fixtures are kept only in a local temporary preview server and are not included in the deployment. Search covers loaded previews and opened message text; it does not search unread provider messages. Facebook and Instagram comment discovery lists posts/media with previews; full history needs a thread read. Confirmed empty post previews are hidden from the thread list. Provider access, ad coverage and history limits remain explicit.

The screen reads data. Facebook/Instagram reply preparation stays in the existing brand workspace with unchanged approval requirements. YouTube access is read-only; reply or moderate in YouTube Studio. Paused connections are never queried.

## Connecting YouTube

1. The application owner enables **YouTube Data API v3** in the Google Cloud project containing the existing Google OAuth client.
2. Register the exact authorised redirect URI `https://senderdeck.devectus.com.au/oauth/social/youtube/callback` on that web client. Preserve existing Gmail and sign-in redirect URIs.
3. Configure `https://www.googleapis.com/auth/youtube.readonly` for the YouTube consent flow and satisfy Google's testing/verification requirements. Existing Gmail consent does not authorise a YouTube channel. No Google settings were changed as part of the inbox code implementation.
4. In SenderDeck, open **Social inbox → Connect YouTube**, choose a brand, and continue with Google using the identity or Brand Account that owns the channel. Only customer owners/admins can connect channels.
5. Choose the returned authorised channel. The server verifies live channel membership and refuses to transfer a channel belonging to another brand. Refresh Social inbox to load its published video comments.

Only read-only YouTube access is requested; Gmail scopes and credentials are unchanged. The flow uses browser-bound, owner-bound one-use state and PKCE. Short-lived grants and tokens are encrypted using the existing encryption key. The refresh token uses the existing private `user_token` column and is excluded from account responses. Existing grant tables are reused, so this release adds no database migration. Stored thread snapshots follow the brand's existing retention policy. YouTube is read on demand; this release adds no unattended monitoring.

Published video comments and replies are supported. Held comments, spam, community posts, live chat and direct messages are excluded. Pagination and quota errors remain visible.

## Validation and release

- Build and typecheck passed; 28 rendered-page tests and 349 unit tests passed.
- Dedicated tests cover all-brand discovery, partial failures, independent cursors, paused/aborted requests, filters, thread identity collisions, OAuth browser/owner binding and PKCE, insufficient consent, channel ownership, token refresh, cursor scope, read-only send barriers and cross-origin writes.
- Native Windows browser QA could not complete because browser control could not reliably identify the browser URL. The local synthetic preview was reachable; no interactive visual verification is claimed.
- The production deployment must preserve the existing public site audience and all existing runtime secrets. Source and archive are prepared together by the Sites workflow helper. Real-data checks use the existing SenderDeck connector and authenticated browser, without changing brand policies or provider permissions.
- Rollback uses the previously deployed saved Site version. No new schema migration needs rollback. Do not revoke existing account grants to roll back the interface.

References: [comment thread listing](https://developers.google.com/youtube/data/reference/rest/v3/commentThreads/list), [reply listing](https://developers.google.com/youtube/data/reference/rest/v3/comments/list), [channel membership](https://developers.google.com/youtube/data/reference/rest/v3/channels/list), [Google web-server OAuth](https://developers.google.com/identity/protocols/oauth2/web-server).
