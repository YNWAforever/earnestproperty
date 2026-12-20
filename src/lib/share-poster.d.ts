export const SHARE_POSTER_WIDTH: 1080;
export const SHARE_POSTER_HEIGHT: 1350;
export const SHARE_POSTER_MIME: "image/svg+xml";

export type ShareQrPath = {
  moduleCount: number;
  gridSize: number;
  path: string;
};

export type SharePosterInput = {
  shareUrl: string;
  listingNo?: string | null;
  listingTitle?: string | null;
  estateName?: string | null;
  priceLabel?: string | null;
  bedroomsLabel?: string | null;
  areaLabel?: string | null;
  floorLabel?: string | null;
  agentName?: string | null;
  agentBranch?: string | null;
  agentLicence?: string | null;
  agentPhone?: string | null;
  agentWhatsapp?: string | null;
  agentAvatarDataUrl?: string | null;
  coverImageDataUrl?: string | null;
  companyName?: string | null;
  companyLicence?: string | null;
};

export function wrapSharePosterText(
  value: unknown,
  options?: { maxUnits?: number; maxLines?: number },
): string[];
export function buildQrPath(value: string): ShareQrPath;
export function buildShareQrSvg(
  value: string,
  options?: {
    size?: number;
    dark?: string;
    light?: string;
    title?: string;
  },
): string;
export function buildSharePosterSvg(input: SharePosterInput): string;
export type AgentHubPosterInput = {
  shareUrl: string;
  agentName?: string | null;
  agentBranch?: string | null;
  agentLicence?: string | null;
  agentPhone?: string | null;
  agentWhatsapp?: string | null;
  agentAvatarDataUrl?: string | null;
  companyName?: string | null;
  companyLicence?: string | null;
};
export function buildAgentHubPosterSvg(input: AgentHubPosterInput): string;
