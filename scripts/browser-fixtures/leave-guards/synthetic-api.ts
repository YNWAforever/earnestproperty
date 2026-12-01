// Reuse the shell ports of the no-link fixture; add only what the transaction form and the
// CMS dialogs read and write. Everything lives in memory: no SQL, no provider.
export * from "../no-link/synthetic-api";
import { fetchAdminPage as shellPage } from "../no-link/synthetic-api";
// FX-19d-1 H-08: the real page's payload must pass the server function's own schema.
import {
  adminCmsVideoSchema,
  adminFaqSchema,
  adminMediaAssetUpdateSchema,
  adminRowIdSchema,
  adminTransactionSchema,
} from "../../../src/lib/neon/admin-write-schemas";

export const membership = {
  role: sessionStorage.getItem("blog-fixture-role") ?? "agent",
  binding: "20000000-0000-4000-8000-000000000001",
};
export async function fetchStaffSession() {
  return { status: "ok", staffId: membership.binding, roles: [membership.role] };
}

const estateId = "70000000-0000-4000-8000-000000000001";
export const estate = {
  id: estateId,
  slug: "synthetic-estate",
  name_zh: "合成屋苑",
  name_en: null,
  district_slug: "kowloon",
  developer: null,
  year_completed: null,
  phases: null,
  total_units: null,
  area_min: null,
  area_max: null,
  description: null,
  hero_image: "/media-editor/fixture.png?hero",
  facilities: [],
  seo_title: "合成標題",
  seo_description: null,
  updated_at: null,
};

export const article = {
  id: "70000000-0000-4000-8000-000000000002",
  slug: "synthetic-article",
  title: "合成文章",
  excerpt: null,
  content: "合成內容",
  cover_image: null,
  category: null,
  reading_minutes: 5,
  published: false,
  published_at: null,
  seo_title: null,
  seo_description: null,
  updated_at: null,
};

type Row = Record<string, unknown>;
const transactions = new Map<string, Row>();
transactions.set("70000000-0000-4000-8000-0000000000aa", {
  id: "70000000-0000-4000-8000-0000000000aa",
  estate_id: estateId,
  estate_name_zh: "合成屋苑",
  deal_type: "sale",
  price: 8500000,
  saleable_area: 600,
  saleable_psf: 14166,
  deal_date: "2026-05-01",
  unit: "A",
  block: "1",
  floor_band: "中層",
  source: "合成來源",
  source_url: null,
  // B-04: the fixture session is an agent, who cannot edit a verified deal.
  verification_state: "unverified",
  published: false,
  agent_id: null,
  agent_name: null,
  attribution_status: null,
  finance_visible: true,
});
export const saves: Row[] = [];
// Every CMS draft save, as parsed by the server's own schema (synthetic-cms.ts).
export const draftSaves: Row[] = [];
export const publications: unknown[] = [];
(window as unknown as { leaveGuardFixture: unknown }).leaveGuardFixture = {
  saves,
  editorReads: 0,
  draftSaves,
  publications,
};

export async function fetchAdminEstateOptions() {
  return [{ id: estateId, name_zh: estate.name_zh, district_slug: estate.district_slug }];
}
export async function fetchAdminTransaction({ data }: { data: { id: string } }) {
  return transactions.get(data.id) ?? null;
}
export async function saveAdminTransaction({ data }: { data: Row }) {
  adminTransactionSchema.parse(data);
  const id = (data.id as string | undefined) ?? "70000000-0000-4000-8000-0000000000bb";
  saves.push({ ...data });
  transactions.set(id, {
    ...(transactions.get(id) ?? {}),
    ...data,
    id,
    verification_state: data.verified ? "verified" : "unverified",
    estate_name_zh: estate.name_zh,
    finance_visible: true,
  });
  return { id };
}

const faqs: Row[] = [];
const media = ["屋苑正面", "屋苑花園", "屋苑會所"].map((alt_text, index) => ({
  id: "70000000-0000-4000-8000-00000000001" + index,
  url: "/media-editor/fixture.png?asset=" + index,
  pathname: "estate/front-" + index + ".png",
  size_bytes: 36334,
  content_type: "image/png",
  owner_type: "estate",
  owner_id: estateId,
  alt_text,
}));
export async function fetchAdminEstateFaqs({ data }: { data: { id: string } }) {
  const scope = data.id === estateId ? `estate:${estate.slug}` : null;
  return { scope, faqs: faqs.filter((faq) => faq.scope === scope) };
}
export async function fetchAdminCms() {
  return { estates: [estate], articles: [article], faqs, faqGroups: [] };
}
export const saveAdminProperty = async () => ({ id: estateId });
export async function fetchAdminPage(options: {
  data: { resource: string; q?: string; cursor?: string };
}) {
  const { resource } = options.data;
  if (resource === "estates") return { rows: [estate], total: 1, nextCursor: null };
  if (resource === "articles") return { rows: [article], total: 1, nextCursor: null };
  if (resource === "faqs") return { rows: faqs, total: faqs.length, nextCursor: null };
  if (resource === "media") {
    const matches = media.filter((asset) =>
      (asset.alt_text + asset.pathname).includes(options.data.q ?? ""),
    );
    const offset = options.data.cursor ? 2 : 0;
    return {
      rows: matches.slice(offset, offset + 2),
      total: matches.length,
      nextCursor: !offset && matches.length > 2 ? "fixture-next" : null,
    };
  }
  if (resource === "videos") return { rows: [], total: 0, nextCursor: null };
  return shellPage(options as never);
}
export async function fetchAdminAiKnowledgeStatus() {
  return { enabled: false };
}
export async function saveAdminFaq({ data }: { data: Row }) {
  adminFaqSchema.parse(data);
  const id = crypto.randomUUID();
  faqs.push({ ...data, id, published: true, created_at: null });
  saves.push({ faq: data });
  return { id };
}
export const checkAdminFaqConflicts = async () => ({ existing: [], archived: [] });
export const deleteAdminFaq = async ({ data }: { data: unknown }) => {
  adminRowIdSchema.parse(data);
  return { ok: true };
};
export const restoreAdminFaq = async ({ data }: { data: unknown }) => {
  adminRowIdSchema.parse(data);
  return { ok: true, version: "" };
};
export const rebuildAdminAiKnowledge = async () => ({});
export const saveAdminCmsVideo = async ({ data }: { data: unknown }) => {
  adminCmsVideoSchema.parse(data);
  return {};
};
export const updateAdminMediaAsset = async ({ data }: { data: unknown }) => {
  adminMediaAssetUpdateSchema.parse(data);
  return {};
};
export const fetchAdminDistrictOptions = async () => [{ slug: "kowloon", name_zh: "九龍" }];
// The finance panel is only mounted for admin and manager; this fixture signs in as an agent.
export const fetchTransactionPerformance = async () => null;
export const saveTransactionPerformance = async () => ({});
export const searchTransactionAttributionOptions = async () => [];
