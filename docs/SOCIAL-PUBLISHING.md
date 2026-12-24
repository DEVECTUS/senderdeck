# TikTok video publishing

Keep `TIKTOK_VIDEO_PUBLISH_SCOPE` unset until TikTok approves Video Publish for the existing app. Check the actual permission string and post settings against TikTok's current Accounts API, verify the SenderDeck media URL prefix with TikTok and update the generated account holder URL in Sites. Confirm the scope is supported by the connector before setting it and deploying. The global publishing switch must also be enabled.

1. Under **Connections → TikTok**, select the brand, tick **Allow video publishing for this connection** and reconnect the intended account. Leaving this unchecked connects for comments only.
2. Under **Publishing → TikTok videos**, choose the brand and destination. Preview a vertical 9:16 H.264/AAC MP4 of 3–60 seconds up to 12 MiB. Review the caption, comments, promotional and AI disclosures. This flow is for immediate organic posts only.
3. Confirm rights and destination before publishing. Keep the page open. Select **Check publication status** to check the provider's post ID. After reloading, select the same account and file to check again during the upload retention period. Check TikTok directly if the result is unclear. Avoid resubmission.

# YouTube video publishing

Owners and admins open **Publishing → YouTube videos**, choose the brand and connect the intended channel with **Upload, publish and reply**. Google must grant both YouTube scopes. The hosting publishing switch must be enabled. Check the exact channel ID before continuing.

Choose a video, title, description, visibility, audience and altered content disclosure. Private is the default. Scheduling uses the browser’s local time and submits a private upload with a future public release. Review and confirm before transmission. Keep the page open. Notifications to subscribers are off.

Use **Refresh latest** to check processing and actual visibility. Upload acceptance does not establish public release. If interrupted, inspect YouTube Studio before starting again. The channel list and `social_youtube_videos` expose provider IDs, status, schedule and available counts. No unattended retries or Meta campaign receipts are created.

# Organic social publishing transport

## Product boundary

SenderDeck tunnels authorised provider activities. Content planning, editorial decisions, calendars and publication schedules belong to the calling agent or external workflow. SenderDeck does not choose topics, compose a content plan, own the content calendar or run a publication timer. Infrastructure maintenance and inbox reconciliation are separate from content scheduling.

The Publishing page is an activity ledger: caller-submitted delivery requests, imported publication history, independent destination status and provider receipts. Its connection checks, duplicate checks, explicit dispatch and reconciliation are transport operations. It provides no topic planning, editorial hold/decline controls or scheduling UI.

`social_publish_prepare` registers an already approved caller-supplied delivery payload; it does not plan or schedule the content. `social_publish_release` and the legacy `social_publish_due` convenience operation execute only when explicitly invoked. Existing policy/date bounds constrain the authority of a request; they are not a SenderDeck schedule. Persisted manifests support integrity, duplicate protection and uncertain-result recovery, not autonomous future publication. The calling workflow remains responsible for timing and for reconciling conflicting native schedules. Do not make SenderDeck the sole scheduler or add a content timer to remove a provider coverage limitation.

Version 0.4.37 adds five independent destinations: Instagram feed, Facebook Page feed, LinkedIn company feed, Instagram Story and Facebook Story. This does not enable customer replies, renew WhatsApp test allowances, expand scopes or install a daily scheduler.

## Authority and setup

The brand owner/admin records existing standing authority with policy_preview and policy_set, binding each channel to its exact account and provider asset. Explicit null accounts record only the exact unconnected target and remain blocked from delivery. Save revision 0 initially, or the current policy revision when changing it. RoutineOnly must be true, paidPromotion false, timezone Australia/Sydney. Saving requires the exact preview confirmation. A caller's cancellation, decline, hold, disable or policy change blocks unstarted writes. Policy-author membership is checked again at dispatch.

Hosting SOCIAL_PUBLISH_ENABLED must explicitly equal true before any public write. Deployment alone leaves this off. Existing SOCIAL_SEND_ENABLED, WhatsApp allowance, inbox validation, monitoring and reply approvals are independent. No production account or policy is created by migration.

Meta needs an app-bound live user grant, exact destination discovery and current CREATE_CONTENT or MANAGE Page task. Facebook publishing requires pages_manage_posts, pages_read_engagement and pages_show_list. Instagram requires instagram_basic, instagram_content_publish, pages_read_engagement and pages_show_list. Facebook Login does not expose Instagram account_type. SenderDeck verifies the exact Page-linked professional account and publishing grant; Meta enforces Story eligibility when creating the unpublished STORIES container. A rejected or unfinished container never proceeds to media_publish. App review, advanced access and granting consent remain actual provider requirements; deployment does not request consent or change current scopes. The explicit owner publishing-connection action can request the required scope upgrade only through Meta consent. A missing scope is a provider setup blocker, not stale client discovery.

In Publishing, choose the exact brand, expand Owner publishing connection under the exact existing Facebook/Instagram destination, and choose Authorize this account for its channel only with separate consent authority. The server uses META_PUBLISH_LOGIN_CONFIG_ID when set, otherwise META_LOGIN_CONFIG_ID. This must be a Facebook Login for Business user-token configuration permitting the displayed required permissions; the actual Meta consent screen remains authoritative. Stop if it asks for unrelated new access. Register callback /oauth/social/publishing/meta/callback on the existing public origin. After consent, choose Inspect returned publishing access, review the exact account and permissions, then Save this exact account connection. The new grant must retain existing scopes, use the same granting identity, verify exact asset/task and pass live publishing checks. Saving replaces only that account credential; other account records, inbox validation evidence and reply policy are preserved, while inbox freshness is invalidated for a later read recheck. Missing scopes after consent preserve the original credential. Saving a successfully checked connection records a fifteen-minute publishing check only for that exact account and selected destination. Other accounts keep their current checks. Other destinations using a replaced credential need their own check; use Check publishing access rather than reconnecting again. Expired checks, missing permissions and actual provider failures still block publishing. The page refreshes readiness after either a successful or failed action and ignores older responses; a failed refresh hides stale readiness until Retry loading activity succeeds. The supporting tools are social_publish_meta_start, meta_inspect and meta_complete. A missing approved permission or misconfigured provider configuration must be corrected by the platform owner in Meta; this release does not make provider changes.

LinkedIn requires LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET, LINKEDIN_COMMUNITY_APPROVED=true only for a genuinely approved configured Community Management app, and optionally LINKEDIN_API_VERSION (default 202608). Register the exact public-origin /oauth/social/linkedin/callback. Organization access requires rw_organization_admin, r_organization_social and w_organization_social, live 3-legged token introspection and an exact approved organization admin/content role. OAuth is a separate explicit owner action. Selection is user/brand bound, expires after ten minutes and cannot reassign another brand's organization. It enables company publishing only, not LinkedIn inbox access. Do not fabricate app approval or use a browser login as an API credential.

New Community Management connections request rw_organization_admin because that product does not provide r_organization_admin. Existing grants with the read-only variant remain valid for organization role checks when they also include both social permissions. SenderDeck uses the administrative scope only for read-only organization discovery and role verification; it does not change Page administrators or settings. See the provider's [product permission table](https://learn.microsoft.com/en-us/linkedin/marketing/increasing-access) and [organization role permissions](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/organizations/organization-access-control-by-role).

## Caller-invoked delivery workflow

1. Discover the brand and actual accounts, then call social_publish_capabilities. Read the policy and save it only within explicit standing owner authority.
2. Import actual historical receipts before preparing a current topic. Import never publishes. Provide the exact local account or explicit null, asset, channel, actual publication time, actual provider ID or URL and positive observation evidence. Unknown Story expiry is null. Historical expired Stories remain published.
3. Upload each approved image with media_prepare (JPEG/PNG, 4 MiB maximum, SHA256), media_chunk (32 KiB decoded per chunk) and media_complete. Local PNG-to-JPEG conversion for Instagram must preserve dimensions and content; record the original sourceSha256. Other platforms can retain PNG. Media is encrypted, expires after at most two days and is exposed to provider fetch only via an opaque expiring signed URL. Provider-fetch URLs are never returned in tools. No arbitrary source URL fetching is supported.
4. social_publish_prepare accepts contentKey, topicDate, title and 1 to 5 independent targets: channel, exact accountId or null, assetId, approved caption, altText and mediaId. Story caption is empty; approved text must be in the separate 9:16 image or full video. No automatic cropping, music, stickers or new links. Feed alt text is submitted and verified only if actual readback supports it. Story alt text is not supported. The brand/date/slot and brand/contentKey combinations are unique. Unfinished targets can be revised with the inspected revision, preserving delivered targets exactly; active or unknown attempts block revision.
5. Inspect the current item and digest. Validate each destination, then preflight. These are separate from inbox freshness. Duplicate scans are bounded and must be exhausted; existing same-day content blocks publication. LinkedIn's published-post scan does not expose native planner scheduling. Incomplete or unsupported schedule coverage requires an actual native published/scheduled/active-Story inspection, then admin clearance_record with observedAt within five minutes and concrete evidence. This cannot override grants, known receipts or uncertain outcomes.
6. Release each destination with itemId, channel and current digest, or call due for this exact brand. Today's Sydney date at/after 09:00 only; no backfill. Each Story requires this topic's corresponding feed receipt. The caller's existing authorized daily task supplies scheduling. This service does not create an automation.
7. Record each independent provider readback receipt. 201 plus LinkedIn x-restli-id is a valid create response with no JSON body; the service then verifies the exact company post. A missing permalink stays null. Unexposed Story expiry stays null. A rejected destination does not stop independent feeds or the other verified feed's Story.
8. Unknown delivery locks retry. Known provider IDs use reconcile (read-only provider requests); lost IDs require positive native receipt import. Never reset an unknown row or republish to test connectivity. A later failed read cannot erase a published receipt. Stale in-flight attempts require reconciliation. Cancellation cannot retract an already dispatched network request.

## Tools and client discovery

All 25 social_publish_* tools are advertised through /api/mcp tools/list; calls authenticate with senderdeck OAuth scope, strict schemas and read/write annotations. The browser management path is Publishing in the main navigation. It shows independent capability blockers and receipts, access checks, duplicate checks, approved per-destination release, reconciliation, owner hold/cancel/decline and separately authorized LinkedIn connection. Upload and approved-policy preparation use the tools above. If server discovery includes the tools but a connected client omits them, refresh client discovery without disconnecting or expanding credentials.

The existing customer reply flow still requires exact draft revision approval. A publishing policy is never reply approval.

## Storage, maintenance and rollback

Apply additive migration 0012_social_publishing.sql before deploying source. Six new tables store encrypted policy/manifest/media, delivery receipts and fresh validation/clearance. Brand/customer removal cascades new records; account disconnection preserves the delivery receipt with null account association. Expired media and checks are removed by existing maintenance. Ordinary items follow brand retention; unresolved publishing/unknown items are retained for reconciliation rather than losing duplicate locks, and remain inspectable after expiry. Resolve these explicitly before routine retention cleanup. No provider content is deleted by cleanup.

Rollback: disable SOCIAL_PUBLISH_ENABLED first and preserve D1 records, then redeploy saved v0.4.36. Do not down-migrate or delete the new tables while there are in-flight/unknown outcomes. The old application does not know the new delivery ledger: pause its daily publishing callers during rollback and do not retry unknown posts outside this service. Existing source, audience, scheduler settings, reply flags and WhatsApp expiry remain unchanged.

## Verification limits

Tests use complete provider fetch interception and synthetic assets. They verify five separate receipts, alt-text honesty, 201/header handling, scope isolation, concurrency, partial revisions, cancellation, native history, bounded scans, unknown locks, read-only reconciliation, media expiry/signature and actual MCP discovery. No real test post or provider consent is performed. Production readiness still requires real provider scopes, app approval and exact destination checks. The current Car Turntable connection lacks publishing scopes and has no configured LinkedIn organization grant; deployment cannot resolve those provider barriers by itself.

Primary API references: [Meta Page methods](https://github.com/facebook/facebook-python-business-sdk/blob/main/facebook_business/adobjects/page.py), [Instagram methods](https://github.com/facebook/facebook-python-business-sdk/blob/main/facebook_business/adobjects/iguser.py), [LinkedIn Posts](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api), [LinkedIn Images](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/images-api), [organization role checks](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/organizations/organization-access-control-by-role).

## Meta short video transport

Apply drizzle/0014_meta_video_slots.sql through the normal release process before serving this code. Existing items occupy slot 1. Existing image grants never imply video approval. Keep the original policy unless the owner approves the exact new preview with allowMetaVideo true and dailySlots between 1 and 5. Each slot holds one topic and one exact video hash for the brand and Sydney date. Slot numbers identify the item, not the time of publication. A multi-slot policy requires social_publish_release with the approved item, channel and digest. The caller remains responsible for timing and verified consent, including content disclosures.

1. Check the exact brand, provider, saved asset, publishing permissions and fresh validation. Require the advertised videoPlacement and the current policy. No video dispatch to LinkedIn, YouTube or TikTok through this Meta path.
2. Complete editorial review and full audiovisual decode externally. Use a standard nonfragmented 9:16 MP4 (H.264 avc1 with AAC mp4a, 540–1080 pixels wide, 3–60 seconds, maximum 12 MiB). Server checks cover declared media structure and geometry. They cannot attest to actual playback, copyright or creative approval. Reuse the encrypted mediaId for all four approved placements. The 64 MiB active quota remains in force.
3. Register the clip with its stable contentKey, topicDate and slot. Use instagram_feed and facebook_feed for Reels, instagram_story and facebook_story for separate full Video Stories. Supply empty Story captions. Store the accessibility description in altText, which is not sent for video.
4. Check published and scheduled posts and active Stories before dispatch. Other verified video IDs on this exact account and channel can be distinguished from unknown matches. When native coverage is incomplete require fresh independent planner inspection. Do not treat an unavailable collection as empty.
5. Release and reconcile the corresponding Reel before its separate Story. Instagram prepared means recheck the same container. The Facebook upload target must be Meta's HTTPS rupload host. An accepted upload or finish request is insufficient. Unknown after a final write requires reconciliation or verified native receipt import with the original slot. Never submit a replacement to clear an unknown state.
6. Roll back code only after disabling new video policies and draining or reconciling in-flight items. Preserve the database, encrypted manifests, hashes and receipts. Never restore a single-topic index over a date containing multiple items.

Provider references include [Instagram Reel creation](https://www.postman.com/meta/workspace/instagram/request/23987686-b8a5e4a2-1fe5-4eaa-9cf3-de8eab636de9), [Facebook Reels](https://www.postman.com/meta/facebook/request/juhnm3q/4-publish-reel) and [Page Stories](https://developers.facebook.com/docs/page-stories-api/). Perform an authorised test on connected assets before enabling unattended dispatch. Local tests use intercepted provider responses.

## Native AI disclosure for Meta video

Set `isAiGenerated` to true on `social_publish_prepare` for a synthetic clip, including generated narration. This is a top-level field. Inspect every target for the flag before approving the digest. Each MP4 target is uploaded separately. Do not assume a native reshare inherits the original label.

SenderDeck submits `is_ai_generated` at [Instagram container creation](https://github.com/facebook/facebook-python-business-sdk/blob/26.0.0/facebook_business/adobjects/iguser.py#L946) and on Facebook [Reel](https://github.com/facebook/facebook-python-business-sdk/blob/26.0.0/facebook_business/adobjects/page.py#L5117) and [Story](https://github.com/facebook/facebook-python-business-sdk/blob/26.0.0/facebook_business/adobjects/page.py#L5159) finish. A verified disclosure requires a true flag on the corresponding [Instagram media](https://github.com/facebook/facebook-python-business-sdk/blob/26.0.0/facebook_business/adobjects/igmedia.py#L41) or [Facebook video](https://github.com/facebook/facebook-python-business-sdk/blob/26.0.0/facebook_business/adobjects/advideo.py#L108). A Facebook Story also needs its own matching video ID.

Use `social_publish_inspect` to check the delivery ID, provider ID and receipt. Require `nativeAiDisclosure` equal to `verified` and the expected `disclosureMediaId`. Publication and disclosure are independent. A published receipt with unverified or not_set disclosure must never be reposted. Check the label natively. AI Stories remain blocked until the Reel flag is verified. Use social_publish_inspect with liveChannel to check an existing ID without updating the ledger. An incomplete duplicate scan cannot clear dispatch. API verification confirms the saved flag only. For unknown delivery use `social_publish_reconcile` with brandId, itemId and channel. Never resubmit uncertain delivery. If readback is unavailable inspect the exact native post and its AI info before deciding how to recover. No setting enables dispatch or new permissions automatically.

## Facebook Reel disclosure when Graph returns 100

Only an owner or brand admin who opened the exact public Reel and its AI content dialog may use `social_publish_disclosure_record`. Confirm the creator-added label explicitly names the connected Page. The badge alone, caption, automatic detection, another Reel or a prior report cannot establish that. Stop if the dialog is unavailable or unclear.

Use the exact brandId, itemId, digest, accountId, assetId and Reel providerId from inspection. Supply the canonical www.facebook.com Reel URL, the first creator attribution sentence without its final period, the actual observation time in Unix milliseconds and explicit confirmation. The server independently checks the live Reel identity, caption, publication and Graph error. The admin observation is audited separately and expires five minutes after observation. It satisfies only the matching Story's source Reel label check. All approval, duplicate, permission and Story disclosure checks remain required. Never resubmit the live Reel.

# Page Spark Books · Facebook first releases

Use SenderDeck MCP as the workspace owner. Use the Graph asset and account below. Keep the original content key and Sydney topic date. No browser inspection is required when the publisher has authoritative evidence covering every writer, including native attempts. If a writer, private draft, transfer or prior attempt cannot be accounted for, stop. A missing Page search result or zero SenderDeck receipts is insufficient.

## Check before upload

Call `social_publish_capabilities` with this shape, substituting actual values from the publisher's authoritative ledger. This example is JavaScript notation. Only supply zeros and true if independently verified. Keep the record reference stable. Use the actual epoch milliseconds of the evidence check. The approved caption and title must be exact.

```js
const brandId = "4806a8a7-d3af-4747-b298-091086ff992f"
const base = {
  "accountId": "39d53fc5-ce81-4a3f-9f78-fb437f213b13",
  "assetId": "1474737589048265",
  "channel": "facebook_feed",
  "contentKey": "2026-11-25-02",
  "topicDate": "2026-11-25",
  "sha256": "3e428ac5788ccf44e858001e0a3fe39911f9323157a7974ee03919bc2549e2e9",
  "bytes": 11548823
}
const firstRelease = {
  reference, checkedAt, contentKey: base.contentKey, sha256: base.sha256,
  assetId: base.assetId, outcome: "never_submitted",
  allWritersCovered: true, drafts: 0, scheduled: 0, transfers: 0
}
const check = { ...base, title, caption, firstRelease }
const result = await social_publish_capabilities({brandId, recoveryCheck: check})
```

Use `duplicateCheck === "passed"` and `nextAction`. The separate `cleared` flag stays false because a read-only check never authorises posting. Do not poll the history list. A hold is terminal until the named blocker is resolved. For already_published, inspect the returned item without dispatch. For pending or unknown transfers reconcile before further action. No automatic retries.

## Approval

Revision 1 covers routine videos only from 17 December. Individual approval of a fresh preview remains available. To preview a separate owner exception for one or more reviewed late first releases, keep every routine setting exactly as saved. Each entry requires its own approved content key, SHA256 and bytes. The list replaces prior exceptions. Never include uncertain items. No saving without the owner's explicit approval of those exceptions.

```js
const policy = await social_publish_policy_get({brandId})
const amendment = {brandId, ...policy.config, enabled:true, revision:policy.revision,
  lateFirstReleases:[{contentKey:base.contentKey,sha256:base.sha256,bytes:base.bytes}]}
const proposed = await social_publish_policy_preview(amendment)
```

Only after approval use `social_publish_policy_set` with the exact amendment, confirmed true and confirmation equal to proposed.requiredConfirmation. Re-read before use. Saving changes the policy revision and previously prepared routine items may need review. No policy change is necessary for individual approval.

## Publisher only

1. For prepare_media transfer the approved original using social_publish_media_prepare, zero-based social_publish_media_chunk and social_publish_media_complete. Verify byte count and SHA256. For preview_existing_media use the returned mediaId after checking social_publish_media_status. Refresh the record after large transfers.
2. Call `social_publish_recovery_preview({brandId,...check,mediaId,isAiGenerated:true})`. Use the exact reviewed caption, title and current firstRelease. If standingApproval is false, obtain explicit approval of this preview. Otherwise use the returned approvalReference.
3. After preview, refresh the authoritative checks on the same ledger reference. Within five minutes, invoke once only if clear. Use real evidence strings identifying the inspected records for history, drafts, scheduled and transfers. Supply the exact individual approval reference or the returned policy reference. Never assert nativeClear when coverage is incomplete.

```js
await social_publish_recovery_release({
  brandId,...check,mediaId,isAiGenerated:true,
  firstRelease:{...firstRelease,checkedAt:observedAt},
  observedAt,approvalReference,history,drafts,scheduled,transfers,
  priorOutcome:"never_submitted",nativeClear:true,confirmed:true,
  ticket:preview.ticket,confirmation:preview.confirmation
})
```

4. Verify state, permalink, actual Sydney time and AI disclosure separately. If state is published and disclosure is unverified, keep the receipt and never resend. Use social_publish_reconcile with readOnly true and the exact brandId, itemId and facebook_feed channel to check an uncertain outcome. If no provider ID exists, hold for investigation.

The six first-release keys are 2026-11-23-04, 2026-11-24-01/02/03/05 and 2026-11-25-02. Keep 2026-11-23-01, 2026-11-23-02 and 2026-12-01-05 held. Flower 2026-11-23-03 is already published.

## Interrupted Facebook Reel upload

For Page Spark Books only, call social_publish_capabilities with the original recoveryCheck fields and no evidence first. Require status interrupted_before_finish, finishAttempted false, the expected itemId, mediaId and resumeDeliveryId. Never restart a publish or readback failure. A retained priorUploadId identifies an old upload, and does not prove successful transfer. The restart uses a new Facebook upload session from the existing SenderDeck MP4. It cannot resume at a byte offset.

Use social_publish_inspect for the unchanged title, caption and media ID. Follow the first-release preview and release sequence with the same policy revision. For both calls include the returned resumeDeliveryId and use firstRelease.outcome = "upload_interrupted". For release also use priorOutcome = "upload_interrupted". Keep the same reference between preview and release, refresh checkedAt and observedAt together after preview, and supply the real inspection evidence. Check for competing transfers or other attempts before asserting nativeClear. Do not treat the interrupted session as a successful transfer or assert it never started. Submit once only. Inspect any uncertain result. Never repeat a finish request.

Before an authorised restart, use social_publish_recovery_preview with the full proposed release arguments and verifyOnly true. This read-only call must return verification passed and dispatchAttempted false. On an error preserve isError and content[0].text before decoding. Never assume HTTP 200 means approval. Confirm the original delivery has not changed. For the publisher's authorised release only, remove verifyOnly and use the exact validated payload within its five-minute window. Never repeat a request automatically.

### Account-specific daily post allowance

After migration 0015, SOCIAL_UNCAPPED_OWNER_ID may contain one internal SenderDeck user ID. Only that authenticated user, while an owner of the selected brand, can use additional slots. Removing the setting revokes the exception. Read uncappedDailyPosts in social_publish_capabilities or the saved policy response. Keep the original dailySlots schedule and use a distinct positive slot for each additional approved item, followed by explicit item and channel release. Reuse the same slot, content key and digest on inspection. Never assign a fresh slot to retry a failed post. Date, account, media, approval, provider, duplicate and disclosure checks still apply. The 64 MiB active media allowance is separate.

## Car Turntable overdue video

Only the brand owner can release an individually approved past AI video. Keep the original item and date. Stop any competing native workflow first. Inspect all writers, live history, drafts, schedules and transfers from the original date through now. Reconcile uncertain submissions. A second record with the same video blocks release unless cancelled without any attempt.

Call social_publish_overdue_preview with brandId, itemId, channel, digest, nativeClear true, observedAt (epoch ms) and evidence of those checks. Review the exact account, caption, SHA256 and date. With explicit owner approval to publish this placement now, call social_publish_overdue_release within five minutes with identical inputs, confirmed true and confirmation equal to requiredConfirmation. Use facebook_feed and instagram_feed for Reels. Verify each Reel and its AI label before separately approving facebook_story or instagram_story. Inspect receipts for actual publication time and original topic date. Reconcile unknown outcomes without resubmitting.

## Page Spark Books duplicate checks

Use social_publish_list with brandId, pageAccountId and topicDate. Inspect edges, gaps and unresolved transfers. Pass nextOffset as offset with the unchanged snapshotDigest to continue. Optional review takes contentKey, title, caption, sha256 and optionally providerId for read-only Page ownership, exact description, ready status and publication time checks. Match hints never prove byte identity or authorise retry. An empty response cannot rule out other writers or hidden drafts.

Use social_publish_capabilities with brandId and recoveryCheck containing accountId, assetId, channel facebook_feed, contentKey, topicDate, bytes, sha256, title and caption. For the three individually reviewed December first-release candidates only, attach a fresh firstRelease from an authoritative all-writer ledger covering drafts, schedules and transfers. Never synthesize zero counts. This does not add any policy approval. Only use recovery preview after a successful check, with individual owner approval required before dispatch. Prior uncertain submissions remain held. Daily items retain normal preflight and release checks.

For a same-day Page Spark Books Reel, social_publish_preflight also accepts this exact owner firstRelease record. It covers only an unavailable private draft collection (Graph 100 before any rows). Partial pagination, unavailable video or schedule history and conflicting matches still hold.
