# SenderDeck Google verification work record

## 18 December 2026

The owner approved production and review. Google Auth Platform confirmed External, In production. Google verified the SenderDeck by DEVECTUS branding and confirmed it is being shown to users. No changes to permissions or redirects.

Data access review remains unsubmitted. The form requires a YouTube demo URL before saving. Selected Email client and Email productivity and entered the following draft explanations. Recheck these fields if the tab closes.

- SenderDeck uses youtube.readonly to show the selected channel, its uploads, video status, comments and replies. Users who choose to upload or schedule videos and reply to comments grant youtube.force-ssl. Read-only access cannot publish, and upload-only access cannot post comment replies. SenderDeck does not offer deletion of videos or comments.
- SenderDeck is an email client for multiple accounts. Users use gmail.readonly to search and read selected messages and download attachments. Metadata alone cannot provide message bodies or files. Users use gmail.compose to create, update and review Gmail drafts and send a draft after confirming the sender, recipients, subject and attachments. Send-only access cannot manage drafts. We do not request permission to modify inbox messages.

Use a dedicated test mailbox and channel with synthetic data. Record the real unverified app screen, consent and each requested use. Review the recording before sharing it with Google. The earlier publication and email demos predate the YouTube integration.

## 17 December 2026

Search Console reported seven indexed pages and a general HTTP sitemap fetch error. Resubmission succeeded and Google read all seven URLs on 17 December. The original HTTP failure was not reproducible. Sites version 125 (41daeba) passed type checking, build and rendered HTML tests. All seven production URLs returned HTTP 200 with matching canonicals and indexing enabled. Homepage JSON-LD and Google disclosures are live. Search ranking changes remain unmeasured.

Google Cloud required fresh DEVECTUS authentication. No review submission or audience change yet. The Gmail compose permission also supports sending the confirmed provider draft. Include this in the demonstration using test data only.

15 December 2026 · DEVECTUS · Google Cloud project devectus-multi-account-email

## Verified changes

- Matched project number 732099148517 against the live Google sign-in client. Google Auth Platform showed Testing. Registered youtube.readonly and youtube.force-ssl alongside existing Gmail and identity declarations. Verified the public homepage, privacy and terms links after saving. YouTube Data API v3 reported Enabled.
- Donova's callback reached token_exchange. Local workerd rejected redirect mode error before network access. Changed all YouTube requests to manual mode without following redirects. Upload progress still requires a matching 308 byte range.
- SenderDeck 0.4.66, Sites version 121, commit 6eb94e0605d273a7b32e7d72a95e7693bbd96ca5. Typecheck, 408 unit tests and 28 rendered tests passed. Local Miniflare with simulated Google responses completed token refresh and channel listing. Live channel consent, video access and publication require separate evidence. Version 120 restores the previous code and its known redirect defect.

## Review preparation

Google verification has not been submitted. Keep the testing audience until the release decision. Verify domain ownership, ensure the public pages describe YouTube access and retention, and confirm the review requirements for the shared restricted Gmail permissions. Prepare the Google demo using a dedicated test account, showing both consent choices, exact channel selection, reading videos and comments, a private test upload, reply approval, disconnect and revocation. Record Gmail reading and draft management separately as required. Review the recording for personal data before sharing. Do not publish customer content as a test.

## Proposed permission explanations for owner review

- youtube.readonly lets a user select their channel, see its uploads, check processing and visibility, and read available published comments and replies without granting write access.
- youtube.force-ssl supports an optional workflow for uploading and scheduling videos and replying to top-level comments. The upload-only permission cannot post comment replies. SenderDeck does not expose video or comment deletion in this workflow.
- gmail.readonly supports selecting and reading mailbox threads and attachments. gmail.compose supports creating and editing provider drafts. Verify all currently exposed mailbox operations before final submission.

[Verification centre](https://console.cloud.google.com/auth/verification?project=devectus-multi-account-email) · [Google warning criteria](https://support.google.com/cloud/answer/7454865) · [Demo requirements](https://support.google.com/cloud/answer/13804565)
