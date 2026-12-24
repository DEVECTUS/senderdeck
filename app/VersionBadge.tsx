import { version } from "../package.json";

declare const __SENDERDECK_BUILD__: string;

export default function VersionBadge() {
  return <span className="version-badge" title={`SenderDeck version ${version}`} data-build={__SENDERDECK_BUILD__}>{`v${version}`}</span>;
}
