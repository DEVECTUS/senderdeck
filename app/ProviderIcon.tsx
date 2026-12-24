import Image from "next/image";

// Support Next's CommonJS default wrapper in direct Node rendering as well as Vite.
const ProviderImage = (Image as typeof Image & { default?: typeof Image }).default ?? Image;

const marks: Record<string, string> = {
  google: "google.png", microsoft: "microsoft.svg", openai: "openai.svg",
  facebook: "facebook.svg", instagram: "instagram.svg", youtube: "youtube.svg", tiktok: "tiktok.svg", meta: "meta.svg", linkedin: "linkedin.svg", whatsapp: "whatsapp.svg",
};

/** Decorative provider mark: the adjacent provider/account name is the label. */
export default function ProviderIcon({ provider, size = 22 }: { provider: string; size?: number }) {
  const mark = marks[provider.toLowerCase()];
  return mark ? <ProviderImage unoptimized className="provider-icon" src={`/providers/${mark}`} width={size} height={size} alt="" aria-hidden="true" /> : null;
}
