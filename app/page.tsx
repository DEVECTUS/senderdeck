import VersionBadge from "./VersionBadge";
import type { Metadata } from "next";
import { publicPageMetadata, HOME_TITLE, HOME_DESCRIPTION, SITE_ORIGIN } from "./site-seo";
import Image from "next/image";
import BrandSummary from "./BrandSummary";
import WorkspaceNav from "./WorkspaceNav";
import Link from "next/link";
import { getSenderDeckUser, senderDeckSignInPath } from "./senderdeck-auth";

export const metadata: Metadata = {
  ...publicPageMetadata("/"),
  title: HOME_TITLE,
  description: HOME_DESCRIPTION,
};

export const dynamic = "force-dynamic";

export default async function Home() {
  const user = await getSenderDeckUser();
  if (user) return <main className="workspace-page">
    <WorkspaceNav source={user.authSource} email={user.email} active="overview" />
    <header className="workspace-heading"><h1>Overview</h1></header>
    <BrandSummary />
  </main>;
  return (
    <main className="product-page">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify({
        "@context": "https://schema.org", "@type": "WebSite", name: "SenderDeck",
        alternateName: "SenderDeck by DEVECTUS", url: SITE_ORIGIN + "/", description: HOME_DESCRIPTION,
        publisher: { "@type": "Organization", name: "DEVECTUS", url: "https://devectus.com.au/" },
      }) }} />
      <nav>
        <Link className="brand-lockup" href="/" aria-label="SenderDeck home">
          <Image
            className="senderdeck-mark"
            src="/senderdeck-mark.svg"
            alt=""
            width={1024}
            height={1024}
            priority
          />
          <span className="wordmark">SenderDeck</span><VersionBadge />
        </Link>
        <div className="nav-user"><a className="quiet-link" href="#capabilities">Capabilities</a><Link className="quiet-link" href="/install">Install</Link><a className="quiet-link" href={senderDeckSignInPath("/accounts")}>Sign in</a></div>
      </nav>
      <section className="hero">
          <p className="eyebrow">{"// Open-source conversation tools by DEVECTUS"}</p>
          <h1>Every inbox.<br /><span>One workspace.</span></h1>
          <p className="lede">
            SenderDeck brings email and social media into one workspace for each brand.
            Read messages, review comments and draft replies with Codex or Claude.
            Nothing sends until you confirm the email or approve the relevant social workflow.
          </p>
          <div className="hero-actions">
            <a className="primary" href={senderDeckSignInPath("/settings")}>
              Connect email accounts
            </a>
            <Link className="secondary dark" href="/install">Install for Codex or Claude</Link>
          </div>
        </section>

      <section className="product-capabilities" id="capabilities" aria-labelledby="capabilities-title">
        <div className="product-section-heading"><div><p className="eyebrow">{"// What SenderDeck does"}</p><h2 id="capabilities-title">Email and social media<br /><span>for every brand.</span></h2></div><p>Choose which accounts to connect and what each one can access.</p></div>
        <div className="product-capability-grid">
          <article><span className="product-state available">Available</span><h3>Gmail &amp; Microsoft Outlook</h3><p>Connect up to 10 mailboxes per user. Search and read messages, download attachments, choose an authorised Gmail alias and prepare or update provider-hosted drafts.</p><p>Inspect the sender, recipients, subject, files and current revision before a separate send confirmation.</p><Link href="/settings">Manage email accounts →</Link></article>
          <article><span className="product-state available">Available</span><h3>Brands &amp; enquiry workflows</h3><p>Organise customers, brands and account associations. Set language, tone, verified facts and escalation rules. Track enquiry ownership, next actions and activity with customer role controls.</p><p>Social drafts and history snapshots are encrypted and expire. Replies require approval of the exact revision.</p><Link href="/conversations">Explore Conversations →</Link></article>
          <article><span className="product-state pending">Meta eligibility required</span><h3>WhatsApp Business</h3><p>Connect an existing WhatsApp Business phone app through Coexistence, or select an existing Cloud API number. Meta checks business and number eligibility during onboarding.</p><p>Once connected and validated, retained incoming messages support text drafts and approved replies within the 24-hour window. Templates and media sending are unavailable.</p><Link href="/connect/meta?provider=whatsapp">Set up WhatsApp Business →</Link></article>
          <article><span className="product-state pending">Requires Meta access</span><h3>Facebook &amp; Instagram</h3><p>Review messages and comments by brand. Connect a Facebook Page or Instagram professional account and enable publishing separately.</p><Link href="/social-setup">Check Meta requirements →</Link></article>
          <article><span className="product-state pending">Requires Google access</span><h3>YouTube</h3><p>Read video comments and replies. Choose additional access to upload videos, schedule publication and reply to comments.</p><Link href="/privacy#google-data">How Google access works →</Link></article>
          <article><span className="product-state pending">Approval pending</span><h3>LinkedIn &amp; coverage limits</h3><p>LinkedIn community access needs programme and data-use approval. Page messaging requires separate partner access. No LinkedIn inbox coverage is currently provided.</p><p>Instagram mentions, social attachment sending and unsupported history remain explicit gaps for native review.</p><Link href="/social-setup#linkedin">Review provider limits →</Link></article>
        </div>
      </section>

      <section className="principles" aria-label="Product principles">
        <article>
          <span>01</span>
          <h2>Explicit account scope</h2>
          <p>Choose one sender or brand account for each action. Mailbox credentials stay with their owner. Customer roles control social access.</p>
        </article>
        <article>
          <span>02</span>
          <h2>Deliberate sending</h2>
          <p>Email drafts stay with the provider. Social drafts expire locally. Confirm the sender, recipients and attachments before sending email.</p>
        </article>
        <article>
          <span>03</span>
          <h2>Clear data boundaries</h2>
          <p>Email content is fetched on demand. Optional social content is encrypted with expiry controls, while policies and enquiry metadata support review.</p>
        </article>
      </section>

      <section className="open-source" aria-labelledby="open-source-title">
        <div className="open-source-copy">
          <p className="eyebrow">{"// Built in the open"}</p>
          <h2 id="open-source-title">Public code.<br /><span>Human stakes.</span></h2>
          <p>
            Trust should be inspectable. SenderDeck is open source under the MIT License, so people
            can inspect how it handles identity, account routing, brand policies, stored data and reply approvals.
          </p>
          <a
            className="source-link"
            href="https://github.com/DEVECTUS/senderdeck"
            target="_blank"
            rel="noopener noreferrer"
          >
            Explore the open-source code <span aria-hidden="true">↗</span>
          </a>
        </div>
        <div className="open-source-notes" aria-label="Why DEVECTUS builds in public">
          <article>
            <span>01</span>
            <div>
              <h3>Earn trust in public</h3>
              <p>Security boundaries, data handling, and every release are open to scrutiny.</p>
            </div>
          </article>
          <article>
            <span>02</span>
            <div>
              <h3>Safety is product work</h3>
              <p>Explicit sender identities, minimal retention, and human confirmation are core features.</p>
            </div>
          </article>
          <article>
            <span>03</span>
            <div>
              <h3>Contribute with context</h3>
              <p>Explore the architecture, report reproducible issues or contribute code and documentation. Provider activation requirements are documented alongside the implementation.</p>
            </div>
          </article>
        </div>
      </section>

      <footer>
        <div className="builder-attribution">
          <a
            className="devectus-link"
            href="https://devectus.com.au"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Visit DEVECTUS, designer and builder of SenderDeck"
          >
            <span>Designed &amp; built by</span>
            <Image
              src="/devectus-logo-black.png"
              alt="DEVECTUS"
              width={1776}
              height={354}
            />
          </a>
          <p>Bespoke software and automation platforms for Australian organisations.</p>
        </div>
        <div>
          <p>Up to 10 email accounts per user, plus customer and brand workspaces.</p>
          <p>Social access and hosted monitoring await activation. Automatic sending is disabled.</p>
          <div className="footer-links">
            <Link href="/privacy">Privacy</Link>
            <Link href="/terms">Terms</Link>
            <Link href="/security">Security</Link>
            <Link href="/support">Support</Link>
            <Link href="/install">Install</Link>
            <Link href="/settings">Configuration</Link>
            <Link href="/conversations">Conversations</Link>
            <Link href="/social-setup">Provider status</Link>
            <a href="https://github.com/DEVECTUS/senderdeck/blob/main/CONTRIBUTING.md">Contribute</a>
          </div>
        </div>
      </footer>
    </main>
  );
}
