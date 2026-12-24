import type { OverviewBrand, SocialConnection } from "./account-overview-data";

export default function BrandIcon({brand, allAccounts, refresh=0}: {
  brand: OverviewBrand; allAccounts: SocialConnection[]; refresh?: number;
}) {
  return <i aria-hidden="true">{brand.name.slice(0,2).toUpperCase()}
            {allAccounts.some(a => a.brand.id === brand.id && !a.paused && ["connected","limited"].includes(a.status)
              && ["facebook","instagram"].includes(a.provider)) &&
              // eslint-disable-next-line @next/next/no-img-element -- authenticated same-origin thumbnail
              <img key={refresh} alt="" width={30} height={30} loading="lazy" decoding="async" fetchPriority="low"
                src={"/api/social/brand-image?brand="+encodeURIComponent(brand.id)}
                onLoad={event=>{event.currentTarget.style.opacity="1";}}
                onError={event=>{event.currentTarget.style.opacity="0";}}/>}
          </i>;
}
