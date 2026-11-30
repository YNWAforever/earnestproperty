import { useWorkspaceCurrent } from "@/hooks/use-workspace-current";
import { ADMIN_ERROR_CODES, adminErrorMessage } from "@/components/admin/admin-error-text";
import { useCallback, useEffect, useRef, useState } from "react";
import { CmsImageField } from "@/components/admin/CmsEditorFields";
import type { FormEvent } from "react";
import { flushSync } from "react-dom";
import { History, Save, Upload } from "lucide-react";
import { toast } from "sonner";

import { CmsPublicationCompare } from "@/components/admin/CmsPublicationCompare";
import { AdminConfirmDialog } from "@/components/admin/AdminConfirmDialog";
import { CmsRestoreConfirm } from "@/components/admin/CmsRestoreConfirm";
import { useCmsCanRestore } from "@/components/admin/use-cms-can-restore";
import { ESTATE_EDITOR_LABELS } from "./estate-editor-labels";
import { useRouteLeaveGuard } from "@/hooks/use-unsaved-changes-guard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  deleteAdminFaq,
  fetchAdminEstateFaqs,
  fetchAdminDistrictOptions,
  saveAdminFaq,
} from "@/lib/neon/admin-data";
import {
  archiveAdminCmsResource,
  fetchAdminCmsEditor,
  publishAdminCmsRevision,
  restoreAdminCmsRevision,
  saveAdminCmsDraft,
} from "@/lib/neon/admin-cms";
import type { CmsEditState, CmsPayloadValue, CmsRevisionSummary } from "@/lib/neon/admin-cms.types";
import { CMS_REVISION_STATE_LABELS } from "@/lib/admin/glossary";
import { formatHkDate } from "@/lib/format";
import { EstatePreviewCard } from "./EstatePreviewCard";

type DistrictOption = { id: string; slug: string; name_zh: string };

function splitList(value: string) {
  return value
    .split(/[\n,]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function createInitialForm(payload?: Record<string, CmsPayloadValue> | null, resourceId?: string) {
  const p = payload ?? {};
  return {
    id: resourceId,
    slug: typeof p.slug === "string" ? p.slug : "",
    name_zh: typeof p.name_zh === "string" ? p.name_zh : "",
    name_en: typeof p.name_en === "string" ? p.name_en : "",
    district_slug: typeof p.district_slug === "string" ? p.district_slug : "",
    developer: typeof p.developer === "string" ? p.developer : "",
    year_completed: p.year_completed != null ? String(p.year_completed) : "",
    phases: p.phases != null ? String(p.phases) : "",
    total_units: p.total_units != null ? String(p.total_units) : "",
    area_min: p.area_min != null ? String(p.area_min) : "",
    area_max: p.area_max != null ? String(p.area_max) : "",
    description: typeof p.description === "string" ? p.description : "",
    hero_image: typeof p.hero_image === "string" ? p.hero_image : "",
    facilities: Array.isArray(p.facilities) ? p.facilities.join("\n") : "",
    seo_title: typeof p.seo_title === "string" ? p.seo_title : "",
    seo_description: typeof p.seo_description === "string" ? p.seo_description : "",
    aliases: Array.isArray(p.aliases) ? p.aliases.join("\n") : "",
    address: typeof p.address === "string" ? p.address : "",
    blocks: p.blocks != null ? String(p.blocks) : "",
    school_net_code: typeof p.school_net_code === "string" ? p.school_net_code : "",
    transport_note: typeof p.transport_note === "string" ? p.transport_note : "",
    district_id: typeof p.district_id === "string" ? p.district_id : "",
    avg_saleable_psf: p.avg_saleable_psf != null ? String(p.avg_saleable_psf) : "",
    lat: p.lat != null ? String(p.lat) : "",
    lng: p.lng != null ? String(p.lng) : "",
    verified_at: typeof p.verified_at === "string" ? p.verified_at : null,
  };
}

type FormState = ReturnType<typeof createInitialForm>;

function parseNullableNumber(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isNaN(parsed) ? null : parsed;
}

/** Builds the CMS draft payload from form state -- every estate field, not
 * just the ones this form's own UI exposes, since it always starts from a
 * full fetched payload (see createInitialForm) and only overlays edits. */
function buildPayload(
  form: FormState,
  original?: Record<string, CmsPayloadValue> | null,
): Record<string, unknown> {
  const normalized: Record<string, unknown> = {
    slug: form.slug.trim(),
    name_zh: form.name_zh.trim(),
    name_en: form.name_en.trim() || null,
    district_slug: form.district_slug.trim(),
    developer: form.developer.trim() || null,
    year_completed: parseNullableNumber(form.year_completed),
    phases: parseNullableNumber(form.phases),
    total_units: parseNullableNumber(form.total_units),
    area_min: parseNullableNumber(form.area_min),
    area_max: parseNullableNumber(form.area_max),
    description: form.description.trim() || null,
    hero_image: form.hero_image.trim() || null,
    facilities: splitList(form.facilities),
    seo_title: form.seo_title.trim() || null,
    seo_description: form.seo_description.trim() || null,
    aliases: splitList(form.aliases),
    address: form.address.trim() || null,
    blocks: parseNullableNumber(form.blocks),
    school_net_code: form.school_net_code.trim() || null,
    transport_note: form.transport_note.trim() || null,
    district_id: form.district_id || null,
    avg_saleable_psf: parseNullableNumber(form.avg_saleable_psf),
    lat: parseNullableNumber(form.lat),
    lng: parseNullableNumber(form.lng),
    verified_at: form.verified_at,
  };
  if (!original) return normalized;
  const initial = createInitialForm(original, form.id);
  return {
    ...original,
    ...Object.fromEntries(
      Object.entries(normalized).filter(
        ([key]) => form[key as keyof FormState] !== initial[key as keyof FormState],
      ),
    ),
  };
}

function cmsErrorMessage(code: string): string {
  return ADMIN_ERROR_CODES[code] ?? "操作失敗，請重試。";
}

async function callCms<T>(call: () => Promise<T>): Promise<T> {
  let result: T;
  try {
    result = await call();
  } catch (err) {
    const status =
      err && typeof err === "object" && "status" in err
        ? Number((err as { status?: unknown }).status)
        : 0;
    if (status === 401) throw new Error("登入已過期，請重新登入後再試。");
    if (status === 403) throw new Error("你的角色沒有此操作的權限，請聯絡管理員或主管。");
    throw new Error(cmsErrorMessage(err instanceof Error ? err.message : String(err)));
  }
  if (
    result &&
    typeof result === "object" &&
    "ok" in result &&
    (result as { ok: unknown }).ok === false
  ) {
    const code = "code" in result ? String((result as { code?: unknown }).code) : "";
    throw new Error(cmsErrorMessage(code));
  }
  return result;
}

export function AdminEstateEditorForm({
  resourceId,
  payload,
  editState,
  initialRevisions,
  onSaved,
  isWorkspaceCurrent,
}: {
  resourceId?: string;
  initialRevisions?: CmsRevisionSummary[];
  editState?: CmsEditState<Record<string, CmsPayloadValue>> | null;
  payload?: Record<string, CmsPayloadValue> | null;
  isWorkspaceCurrent?: () => boolean;
  onSaved: (resourceId: string) => void;
}) {
  const isCurrent = useWorkspaceCurrent(isWorkspaceCurrent);
  const [form, setForm] = useState<FormState>(() => createInitialForm(payload, resourceId));
  // The last saved/loaded state, so leaving with unsaved edits can be caught.
  // This is the largest form in the admin (~40 fields) and a sidebar click
  // used to discard all of it silently; PropertyForm and AgentProfileForm
  // already guard the same way.
  const [pristine, setPristine] = useState<FormState>(() => createInitialForm(payload, resourceId));
  const [reviewed, setReviewed] = useState(editState ?? null);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [imagePending, setImagePending] = useState(false);
  const pendingImage = useRef(false);
  const [archiving, setArchiving] = useState(false);
  const [confirmingPublish, setConfirmingPublish] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<CmsRevisionSummary | null>(null);
  const canRestore = useCmsCanRestore();
  const [pendingFaqDeleteId, setPendingFaqDeleteId] = useState<string | null>(null);
  const [districts, setDistricts] = useState<DistrictOption[]>([]);
  const [districtError, setDistrictError] = useState(false);
  const [districtLoading, setDistrictLoading] = useState(false);
  const [districtAttempt, setDistrictAttempt] = useState(0);
  const [revisions, setRevisions] = useState<CmsRevisionSummary[] | null>(initialRevisions ?? null);
  const [faqData, setFaqData] = useState<Awaited<ReturnType<typeof fetchAdminEstateFaqs>> | null>(
    null,
  );
  const [faqError, setFaqError] = useState(false);
  const faqRequest = useRef(0);
  const [faqSaving, setFaqSaving] = useState(false);
  const [editingFaq, setEditingFaq] = useState<{
    id?: string;
    question: string;
    answer: string;
    sort_order?: number;
    expected_version?: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setDistrictLoading(true);
    fetchAdminDistrictOptions()
      .then((data) => {
        if (!cancelled) {
          setDistricts(data as DistrictOption[]);
          setDistrictError(false);
        }
      })
      .catch(() => {
        if (!cancelled) setDistrictError(true);
      })
      .finally(() => {
        if (!cancelled) setDistrictLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [districtAttempt]);

  async function refreshRevisions(id: string | undefined) {
    if (!id) {
      setRevisions(null);
      return;
    }
    try {
      if (!isCurrent()) return;
      const result = await fetchAdminCmsEditor({
        data: { resourceType: "estate", resourceId: id },
      });
      if (!isCurrent()) return;

      setRevisions(result.revisions);
    } catch {
      if (!isCurrent()) return;

      setRevisions(null);
    }
  }

  const refreshFaqs = useCallback(async () => {
    const request = ++faqRequest.current;
    setFaqData(null);
    setFaqError(false);
    if (!resourceId || !isCurrent()) return;
    try {
      const data = await fetchAdminEstateFaqs({ data: { id: resourceId } });
      if (isCurrent() && request === faqRequest.current) setFaqData(data);
    } catch {
      if (isCurrent() && request === faqRequest.current) setFaqError(true);
    }
  }, [resourceId, isCurrent]);

  useEffect(() => {
    void refreshFaqs();
    return () => {
      faqRequest.current += 1;
    };
  }, [refreshFaqs]);

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function validate(): string | null {
    if (!form.slug.trim()) return "請填寫 Slug";
    if (!form.name_zh.trim()) return "請填寫中文名";
    if (!form.district_slug.trim()) return "請填寫地區 slug";
    return null;
  }

  async function handleSaveDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingImage.current || saving || publishing || !isCurrent()) return;
    const error = validate();
    if (error) {
      toast.error(error);
      return;
    }
    setSaving(true);
    try {
      if (!isCurrent()) return;
      const result = await callCms(() =>
        saveAdminCmsDraft({
          data: {
            resourceType: "estate",
            resourceId: form.id,
            payload: buildPayload(form, reviewed?.payload ?? payload),
            basePublishedVersion: reviewed?.basePublishedVersion ?? null,
            draftRevisionId: reviewed?.draftRevisionId ?? null,
            draftEditVersion: reviewed?.draftEditVersion ?? null,
          },
        }),
      );
      if (!isCurrent()) return;

      // A new estate navigates immediately after saving. Update the leave guard first.
      flushSync(() => {
        setReviewed(result.editState);
        set("id", result.resourceId);
        setPristine({ ...form, id: result.resourceId });
      });
      onSaved(result.resourceId);

      if (!isCurrent()) return;
      await refreshRevisions(result.resourceId);
      if (!isCurrent()) return;

      toast.success("草稿已儲存");
    } catch (err) {
      if (!isCurrent()) return;

      toast.error(adminErrorMessage(err, "未能儲存草稿"));
    } finally {
      if (isCurrent()) {
        setSaving(false);
      }
    }
  }

  async function handlePublish() {
    if (pendingImage.current || saving || publishing || !isCurrent()) return;
    const error = validate();
    if (error) {
      toast.error(error);
      return;
    }
    setPublishing(true);
    try {
      if (!reviewed?.draftRevisionId || isDirty) throw new Error("請先儲存草稿並核對內容後發布。");
      const draft = { resourceId: reviewed.resourceId, revisionId: reviewed.draftRevisionId };

      if (!isCurrent()) return;
      await callCms(() =>
        publishAdminCmsRevision({
          data: {
            resourceType: "estate",
            resourceId: draft.resourceId,
            revisionId: draft.revisionId,
            basePublishedVersion: reviewed.basePublishedVersion,
            draftEditVersion: reviewed.draftEditVersion,
          },
        }),
      );
      if (!isCurrent()) return;

      set("id", draft.resourceId);

      if (!isCurrent()) return;
      const editor = await fetchAdminCmsEditor({
        data: { resourceType: "estate", resourceId: draft.resourceId },
      });
      if (!isCurrent()) return;

      setReviewed(editor.editState);
      onSaved(draft.resourceId);

      if (!isCurrent()) return;
      setRevisions(editor.revisions);
      await refreshFaqs();
      if (!isCurrent()) return;

      toast.success("屋苑已發布");
    } catch (err) {
      if (!isCurrent()) return;

      toast.error(adminErrorMessage(err, "未能發布"));
    } finally {
      if (isCurrent()) {
        setPublishing(false);
      }
    }
  }

  async function handleRestore(revisionId: string) {
    setSaving(true);
    try {
      if (!isCurrent()) return;
      const result = await callCms(() => restoreAdminCmsRevision({ data: { revisionId } }));
      if (!isCurrent()) return;

      if (!isCurrent()) return;
      const editor = await fetchAdminCmsEditor({
        data: { resourceType: "estate", resourceId: result.resourceId },
      });
      if (!isCurrent()) return;

      setReviewed(editor.editState);
      const restored = createInitialForm(editor.payload, result.resourceId);
      setForm(restored);
      setPristine(restored);

      if (!isCurrent()) return;
      setRevisions(editor.revisions);

      toast.success("已還原為新草稿，請檢查內容後發布");
    } catch (err) {
      if (!isCurrent()) return;

      toast.error(adminErrorMessage(err, "還原失敗"));
    } finally {
      if (isCurrent()) {
        setSaving(false);
      }
    }
  }

  async function handleArchive() {
    if (!form.id) return;
    setSaving(true);
    try {
      if (!isCurrent()) return;
      await callCms(() =>
        archiveAdminCmsResource({ data: { resourceType: "estate", resourceId: form.id! } }),
      );
      if (!isCurrent()) return;

      setArchiving(false);

      if (!isCurrent()) return;
      await Promise.all([refreshRevisions(form.id), refreshFaqs()]);
      if (!isCurrent()) return;

      toast.success("屋苑已封存");
    } catch (err) {
      if (!isCurrent()) return;

      toast.error(adminErrorMessage(err, "封存失敗"));
    } finally {
      if (isCurrent()) {
        setSaving(false);
      }
    }
  }

  async function handleSaveFaq(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingFaq || !faqData?.scope || faqSaving) return;
    if (!editingFaq.question.trim() || !editingFaq.answer.trim()) {
      toast.error("請填寫問題及答案");
      return;
    }
    try {
      if (!isCurrent()) return;
      setFaqSaving(true);
      const result = await saveAdminFaq({
        data: {
          id: editingFaq.id,
          scope: faqData.scope,
          question: editingFaq.question,
          answer: editingFaq.answer,
          // Keep the FAQ's order; a new FAQ starts at 0 as before.
          sort_order: editingFaq.sort_order ?? 0,
          expected_version: editingFaq.expected_version,
        },
      });
      if (!isCurrent()) return;

      // A returned { error } is a refusal, not a save.
      if ("error" in result && typeof result.error === "string" && result.error) {
        throw new Error(result.error);
      }
      setEditingFaq(null);

      if (!isCurrent()) return;
      await refreshFaqs();
      if (!isCurrent()) return;

      toast.success("FAQ 已儲存");
    } catch (err) {
      if (!isCurrent()) return;

      toast.error(adminErrorMessage(err, "未能儲存 FAQ"));
    } finally {
      if (isCurrent()) setFaqSaving(false);
    }
  }

  async function handleDeleteFaq(id: string) {
    try {
      if (!isCurrent()) return;
      const result = await deleteAdminFaq({ data: { id } });
      if (!isCurrent()) return;

      if (!isCurrent()) return;
      await refreshFaqs();
      if (!isCurrent()) return;

      if (!result.ok) {
        toast.error("此 FAQ 已被封存或刪除，請重新載入頁面。");
        return;
      }
      toast.success("已封存");
    } catch (err) {
      if (!isCurrent()) return;

      toast.error(adminErrorMessage(err, "未能封存，請重試。"));
    }
  }

  // Archived FAQs are restored from 內容中心 › FAQ; here they are only counted.
  const faqs = faqData?.faqs;
  const publishedFaqs = faqs?.filter((faq) => faq.published) ?? [];
  const archivedFaqCount = (faqs?.length ?? 0) - publishedFaqs.length;

  const disabled = saving || publishing || imagePending;
  const isDirty = (Object.keys(form) as Array<keyof FormState>).some(
    (key) => form[key] !== pristine[key],
  );
  const { dialog: leaveGuardDialog } = useRouteLeaveGuard(isDirty || imagePending);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-start">
      <form onSubmit={handleSaveDraft} className="space-y-7" noValidate>
        {districtError ? (
          <div role="alert" className="space-y-2 rounded-md border p-3 text-sm">
            <p>未能載入地區選項。已輸入內容會保留，請重試或核對存取權限。</p>
            <Button
              type="button"
              variant="outline"
              disabled={districtLoading}
              onClick={() => setDistrictAttempt((value) => value + 1)}
            >
              重新載入選項
            </Button>
          </div>
        ) : null}
        <CmsPublicationCompare
          resourceType="estate"
          resourceId={form.id}
          localPayload={buildPayload(form, reviewed?.payload ?? payload)}
          labels={ESTATE_EDITOR_LABELS}
        />
        <section>
          <h2 className="mb-3 text-sm font-semibold text-muted-foreground">基本資料</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Slug" htmlFor="slug">
              <Input
                id="slug"
                value={form.slug}
                onChange={(e) => set("slug", e.target.value)}
                required
              />
            </Field>
            <Field label="中文名" htmlFor="name_zh">
              <Input
                id="name_zh"
                value={form.name_zh}
                onChange={(e) => set("name_zh", e.target.value)}
                required
              />
            </Field>
            <Field label="英文名" htmlFor="name_en">
              <Input
                id="name_en"
                value={form.name_en}
                onChange={(e) => set("name_en", e.target.value)}
              />
            </Field>
            <Field label="地區 slug（舊）" htmlFor="district_slug">
              <Input
                id="district_slug"
                value={form.district_slug}
                onChange={(e) => set("district_slug", e.target.value)}
                required
              />
            </Field>
            <Field label="發展商" htmlFor="developer">
              <Input
                id="developer"
                value={form.developer}
                onChange={(e) => set("developer", e.target.value)}
              />
            </Field>
            <Field label="落成年份" htmlFor="year_completed">
              <Input
                id="year_completed"
                type="number"
                value={form.year_completed}
                onChange={(e) => set("year_completed", e.target.value)}
              />
            </Field>
            <Field label="期數" htmlFor="phases">
              <Input
                id="phases"
                type="number"
                value={form.phases}
                onChange={(e) => set("phases", e.target.value)}
              />
            </Field>
            <Field label="伙數" htmlFor="total_units">
              <Input
                id="total_units"
                type="number"
                value={form.total_units}
                onChange={(e) => set("total_units", e.target.value)}
              />
            </Field>
            <Field label="面積下限" htmlFor="area_min">
              <Input
                id="area_min"
                type="number"
                value={form.area_min}
                onChange={(e) => set("area_min", e.target.value)}
              />
            </Field>
            <Field label="面積上限" htmlFor="area_max">
              <Input
                id="area_max"
                type="number"
                value={form.area_max}
                onChange={(e) => set("area_max", e.target.value)}
              />
            </Field>
          </div>
          <div className="mt-4">
            <Field label="設施（每行一項）" htmlFor="facilities">
              <Textarea
                id="facilities"
                value={form.facilities}
                onChange={(e) => set("facilities", e.target.value)}
                rows={3}
              />
            </Field>
          </div>
          <div className="mt-4">
            <Field label="描述" htmlFor="description">
              <Textarea
                id="description"
                value={form.description}
                onChange={(e) => set("description", e.target.value)}
                rows={4}
              />
            </Field>
          </div>
        </section>

        <section aria-labelledby="estate-hero-heading">
          <h2 id="estate-hero-heading" className="mb-3 text-sm font-semibold">
            屋苑主圖
          </h2>
          <CmsImageField
            label="屋苑主圖"
            ownerType="estate"
            inputId="hero_image"
            value={form.hero_image}
            disabled={saving || publishing}
            isWorkspaceCurrent={isCurrent}
            onChange={(value) => set("hero_image", value)}
            onUploadingChange={(pending) => {
              pendingImage.current = pending;
              setImagePending(pending);
            }}
          />
        </section>

        <section>
          <h2 className="mb-3 text-sm font-semibold text-muted-foreground">地理及交通</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="別名（每行一個）" htmlFor="aliases">
              <Textarea
                id="aliases"
                value={form.aliases}
                onChange={(e) => set("aliases", e.target.value)}
                rows={3}
              />
            </Field>
            <Field label="地址" htmlFor="address">
              <Input
                id="address"
                value={form.address}
                onChange={(e) => set("address", e.target.value)}
              />
            </Field>
            <Field label="座數" htmlFor="blocks">
              <Input
                id="blocks"
                type="number"
                value={form.blocks}
                onChange={(e) => set("blocks", e.target.value)}
              />
            </Field>
            <Field label="地區（新，district_id）" htmlFor="district_id">
              <Select
                value={form.district_id || "none"}
                onValueChange={(value) => set("district_id", value === "none" ? "" : value)}
              >
                <SelectTrigger id="district_id">
                  <SelectValue placeholder="未指定" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">未指定</SelectItem>
                  {districts.map((district) => (
                    <SelectItem key={district.id} value={district.id}>
                      {district.name_zh}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="緯度 (lat)" htmlFor="lat">
              <Input
                id="lat"
                type="number"
                step="any"
                value={form.lat}
                onChange={(e) => set("lat", e.target.value)}
              />
            </Field>
            <Field label="經度 (lng)" htmlFor="lng">
              <Input
                id="lng"
                type="number"
                step="any"
                value={form.lng}
                onChange={(e) => set("lng", e.target.value)}
              />
            </Field>
            <Field label="平均實呎 (avg_saleable_psf)" htmlFor="avg_saleable_psf">
              <Input
                id="avg_saleable_psf"
                type="number"
                value={form.avg_saleable_psf}
                onChange={(e) => set("avg_saleable_psf", e.target.value)}
              />
            </Field>
          </div>
          <div className="mt-4">
            <Field label="交通備註" htmlFor="transport_note">
              <Textarea
                id="transport_note"
                value={form.transport_note}
                onChange={(e) => set("transport_note", e.target.value)}
                rows={3}
              />
            </Field>
          </div>
        </section>

        <section>
          <h2 className="mb-3 text-sm font-semibold text-muted-foreground">學校網及核實</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="校網編號" htmlFor="school_net_code">
              <Input
                id="school_net_code"
                value={form.school_net_code}
                onChange={(e) => set("school_net_code", e.target.value)}
              />
            </Field>
            <Field label="核實狀態" htmlFor="verified_at">
              <div className="flex min-h-11 items-center gap-3 rounded-md border px-3">
                <span className="text-sm text-muted-foreground">
                  {form.verified_at
                    ? `已核實（${formatHkDate(form.verified_at) ?? form.verified_at}）`
                    : "尚未核實"}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => set("verified_at", new Date().toISOString())}
                >
                  標記為已核實
                </Button>
              </div>
            </Field>
          </div>
        </section>

        <section>
          <h2 className="mb-3 text-sm font-semibold text-muted-foreground">SEO</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="SEO 標題" htmlFor="seo_title">
              <Input
                id="seo_title"
                value={form.seo_title}
                onChange={(e) => set("seo_title", e.target.value)}
              />
            </Field>
          </div>
          <div className="mt-4">
            <Field label="SEO 描述" htmlFor="seo_description">
              <Textarea
                id="seo_description"
                value={form.seo_description}
                onChange={(e) => set("seo_description", e.target.value)}
                rows={3}
              />
            </Field>
          </div>
        </section>

        {form.id ? (
          <section>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-muted-foreground">屋苑 FAQ</h2>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!faqData?.scope || faqSaving || disabled}
                onClick={() => setEditingFaq({ question: "", answer: "" })}
              >
                新增 FAQ
              </Button>
            </div>
            {faqError ? (
              <div role="alert">
                未能載入屋苑 FAQ。{" "}
                <Button type="button" variant="outline" onClick={() => void refreshFaqs()}>
                  重新載入 FAQ
                </Button>
              </div>
            ) : !faqData ? (
              <p role="status">正在載入 FAQ…</p>
            ) : !faqData.scope ? (
              <p className="text-sm text-muted-foreground">發布屋苑後即可管理 FAQ。</p>
            ) : publishedFaqs.length ? (
              <ul className="space-y-2">
                {publishedFaqs.map((faq) => (
                  <li key={faq.id} className="rounded-md border p-3 text-sm">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-medium">{faq.question}</p>
                        <p className="mt-1 text-muted-foreground">{faq.answer}</p>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setEditingFaq({
                              id: faq.id,
                              question: faq.question,
                              answer: faq.answer,
                              sort_order: faq.sort_order,
                              expected_version: faq.version,
                            })
                          }
                        >
                          編輯
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setPendingFaqDeleteId(faq.id)}
                        >
                          封存
                        </Button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">此屋苑暫無 FAQ。</p>
            )}
            {archivedFaqCount > 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">
                另有 {archivedFaqCount} 條已封存，可在內容中心 › FAQ 還原。
              </p>
            ) : null}
          </section>
        ) : null}

        <div className="flex justify-end gap-2 border-t pt-4">
          {form.id ? (
            <Button
              type="button"
              variant="destructive"
              onClick={() => setArchiving(true)}
              disabled={disabled}
            >
              封存
            </Button>
          ) : null}
          <Button type="submit" variant="outline" disabled={disabled}>
            <Save className="h-4 w-4" />
            {saving ? "儲存中…" : "儲存草稿"}
          </Button>
          <Button
            type="button"
            onClick={() => {
              const error = validate();
              if (error) {
                toast.error(error);
                return;
              }
              setConfirmingPublish(true);
            }}
            disabled={disabled}
          >
            <Upload className="h-4 w-4" />
            {publishing ? "發布中…" : "發布"}
          </Button>
        </div>
      </form>

      <div className="space-y-4">
        <EstatePreviewCard form={form} />
        {form.id && revisions ? (
          <div className="rounded-md border p-4">
            <h4 className="text-sm font-semibold">版本紀錄</h4>
            {revisions.length ? (
              <ul className="mt-2 space-y-2">
                {revisions.map((revision) => (
                  <li key={revision.id} className="flex items-center justify-between gap-3 text-sm">
                    <span className="flex items-center gap-2">
                      <Badge variant={revision.state === "published" ? "default" : "outline"}>
                        {CMS_REVISION_STATE_LABELS[revision.state] ?? revision.state}
                      </Badge>
                      <span className="text-muted-foreground">
                        v{revision.versionNumber} ·{" "}
                        {formatHkDate(revision.createdAt) ?? revision.createdAt}
                      </span>
                    </span>
                    {canRestore && revision.state !== "draft" ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={disabled}
                        onClick={() => setPendingRestore(revision)}
                      >
                        <History className="h-4 w-4" />
                        還原
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-muted-foreground">暫無版本紀錄</p>
            )}
          </div>
        ) : null}
      </div>

      <Dialog
        open={editingFaq !== null}
        onOpenChange={(open) => {
          if (!open && !faqSaving) setEditingFaq(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingFaq?.id ? "編輯 FAQ" : "新增 FAQ"}</DialogTitle>
          </DialogHeader>
          {editingFaq ? (
            <form onSubmit={handleSaveFaq} className="grid gap-4">
              <Field label="問題" htmlFor="faq_question">
                <Input
                  disabled={faqSaving}
                  id="faq_question"
                  value={editingFaq.question}
                  onChange={(e) => setEditingFaq({ ...editingFaq, question: e.target.value })}
                />
              </Field>
              <Field label="答案" htmlFor="faq_answer">
                <Textarea
                  disabled={faqSaving}
                  id="faq_answer"
                  value={editingFaq.answer}
                  onChange={(e) => setEditingFaq({ ...editingFaq, answer: e.target.value })}
                  rows={3}
                />
              </Field>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={faqSaving}
                  onClick={() => setEditingFaq(null)}
                >
                  取消
                </Button>
                <Button type="submit" disabled={faqSaving}>
                  儲存
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      <AdminConfirmDialog
        open={archiving}
        title="封存屋苑"
        description="確定要封存此屋苑？封存後會從公開網站下架，但可在版本紀錄中還原。"
        confirmLabel="封存"
        confirmVariant="destructive"
        isPending={saving}
        onOpenChange={setArchiving}
        onConfirm={() => void handleArchive()}
      />
      {/* 發布 goes live on the public site, 還原 overwrites the whole draft and
          FAQ 刪除 is permanent -- all three fired on a single click while
          only 封存 asked first. */}
      <AdminConfirmDialog
        open={confirmingPublish}
        title="發布屋苑資料？"
        description="發布後會即時更新公開網站的屋苑頁面。請確認資料已核對。"
        confirmLabel="發布"
        isPending={publishing}
        onOpenChange={setConfirmingPublish}
        onConfirm={() => {
          setConfirmingPublish(false);
          void handlePublish();
        }}
      />
      <CmsRestoreConfirm
        resource="estate"
        revision={pendingRestore}
        savedPayload={pristine}
        form={form}
        labels={ESTATE_EDITOR_LABELS}
        savedDraft={revisions?.find((revision) => revision.state === "draft")}
        isPending={saving}
        onOpenChange={(open) => {
          if (!open) setPendingRestore(null);
        }}
        onConfirm={(revisionId) => {
          setPendingRestore(null);
          void handleRestore(revisionId);
        }}
      />
      <AdminConfirmDialog
        open={pendingFaqDeleteId !== null}
        title="封存 FAQ？"
        description="公開屋苑頁面會即時移除此問答。之後可在內容中心 › FAQ 還原。"
        confirmLabel="封存"
        confirmVariant="destructive"
        onOpenChange={(open) => {
          if (!open) setPendingFaqDeleteId(null);
        }}
        onConfirm={() => {
          const id = pendingFaqDeleteId;
          setPendingFaqDeleteId(null);
          if (id) void handleDeleteFaq(id);
        }}
      />
      {leaveGuardDialog}
    </div>
  );
}

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <Label htmlFor={htmlFor} className="mb-1.5 block">
        {label}
      </Label>
      {children}
    </div>
  );
}
