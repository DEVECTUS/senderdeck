import type { Metadata } from "next";

export const SITE_ORIGIN = "https://senderdeck.devectus.com.au";

export const HOME_TITLE = "SenderDeck by DEVECTUS | Email and social media inbox";
export const HOME_DESCRIPTION = "Manage Gmail, Outlook and social accounts by brand in SenderDeck. Read messages, draft replies and review Facebook, Instagram and YouTube comments in one workspace.";

// Only public product/documentation pages opt into search indexing.
export function publicPageMetadata(path: string): Metadata {
  return {
    alternates: { canonical: new URL(path, SITE_ORIGIN).href },
    robots: { index: true, follow: true },
  };
}
