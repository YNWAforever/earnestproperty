import { useId, useState, useSyncExternalStore } from "react";
import { formatHkDateTime } from "@/lib/format";
import {
  AgentShareLinkButton,
  AgentShareTableNotice,
} from "@/components/admin/AgentShareLinkButton";
import { useAgentShareContext } from "@/components/admin/use-agent-share-context";
import { agentShareProfileReady } from "@/lib/admin/agent-share-profile";
import type { AgentShareLinkContext } from "@/lib/neon/admin-data.types";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import type { ManagedOffering, ManagedPropertySummary } from "@/lib/neon/admin-properties.types";
import {
  neutralPropertyTitle,
  offeringPrice,
  propertyStatusLabels,
  existingOfferingDeals,
  canSelectProperty,
} from "@/lib/admin/property-management-ui";

function Offer({ offer }: { offer: ManagedOffering | null }) {
  if (!offer)
    return (
      <span className="text-muted-foreground" aria-label="沒有此類放盤">
        —
      </span>
    );
  return (
    <div className="space-y-1">
      <p className="whitespace-nowrap font-semibold tabular-nums">{offeringPrice(offer)}</p>
      <span
        className={`inline-block rounded px-2 py-0.5 text-xs ${offer.status === "active" ? "bg-success-subtle text-success-foreground" : "bg-muted text-muted-foreground"}`}
      >
        {propertyStatusLabels[offer.status] ?? offer.status}
      </span>
      <p className="text-xs text-muted-foreground">{offer.agentName ?? "未指派代理"}</p>
    </div>
  );
}
function Identity({ row }: { row: ManagedPropertySummary }) {
  return (
    <div className="flex min-w-0 gap-3 lg:min-w-52">
      {row.image ? (
        <img
          src={row.image}
          alt=""
          loading="lazy"
          className="h-16 w-20 shrink-0 rounded-md object-cover"
        />
      ) : (
        <div className="flex h-16 w-20 shrink-0 items-center justify-center rounded-md bg-muted text-xs">
          暫無相片
        </div>
      )}
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <Link
          className="font-semibold hover:underline"
          to="/admin/listings/$id"
          params={{ id: row.propertyNo }}
        >
          #{row.propertyNo}
        </Link>
        <p className="text-sm">{row.estateName ?? "未填屋苑"}</p>
        <p className="line-clamp-2 max-w-72 text-xs text-muted-foreground">
          {neutralPropertyTitle(row.title)}
        </p>
        {!row.estateName ? <p className="text-xs text-warning-foreground">屋苑待核實</p> : null}
        {(row.reviewRequired || row.unlinked) && (
          <p className="text-xs text-warning-foreground">
            {row.unlinked ? "編號待核實" : "資料有差異，待核實"}
          </p>
        )}
      </div>
    </div>
  );
}
function ShareButton({
  row,
  context,
}: {
  row: ManagedPropertySummary;
  context: AgentShareLinkContext | null;
}) {
  const sale = row.offerings.sale;
  const rent = row.offerings.rent;
  const saleActive = sale?.status === "active";
  const rentActive = rent?.status === "active";
  if (!saleActive && !rentActive) return null;
  if (!context) return null;
  return (
    <AgentShareLinkButton
      context={context}
      listingNo={row.propertyNo}
      listingTitle={neutralPropertyTitle(row.title)}
      estateName={row.estateName}
      saleableArea={row.saleableArea}
      salePrice={saleActive ? sale.price : null}
      rentPrice={rentActive ? rent.rent : null}
      saleActive={saleActive}
      rentActive={rentActive}
      status="active"
      size="sm"
      className="max-lg:gap-1 max-lg:px-2"
      compact
    />
  );
}

function Actions({
  row,
  context,
}: {
  row: ManagedPropertySummary;
  context: AgentShareLinkContext | null;
}) {
  const sale = row.offerings.sale;
  const rent = row.offerings.rent;
  const saleActive = sale?.status === "active";
  const rentActive = rent?.status === "active";
  const publicOffer = saleActive || rentActive;
  return (
    <div className="flex flex-wrap items-start gap-2 lg:flex-col lg:gap-1">
      <Button asChild size="sm" variant="outline">
        <Link to="/admin/listings/$id" params={{ id: row.propertyNo }}>
          管理
        </Link>
      </Button>
      {publicOffer && (
        <Button asChild size="sm" variant="ghost">
          <Link to="/property/$listingNo" params={{ listingNo: row.propertyNo }}>
            公開預覽
          </Link>
        </Button>
      )}
      {publicOffer && context ? <ShareButton row={row} context={context} /> : null}
    </div>
  );
}
function MobileActions({
  row,
  context,
}: {
  row: ManagedPropertySummary;
  context: AgentShareLinkContext | null;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const saleActive = row.offerings.sale?.status === "active";
  const rentActive = row.offerings.rent?.status === "active";
  const publicOffer = saleActive || rentActive;
  const shareReady = publicOffer && agentShareProfileReady(context);
  return (
    <div className="flex items-start gap-2 lg:hidden">
      <Button asChild size="sm" variant="outline">
        <Link to="/admin/listings/$id" params={{ id: row.propertyNo }}>
          管理
        </Link>
      </Button>
      {shareReady ? (
        <div className="min-w-0 flex-1">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="w-full"
            aria-expanded={open}
            aria-controls={panelId}
            data-property-share-toggle
            onClick={() => setOpen((value) => !value)}
          >
            分享
          </Button>
          {open ? (
            <div
              id={panelId}
              data-property-share-panel
              className="mt-2 min-w-0 rounded-lg border bg-muted/20 p-2"
            >
              <Button asChild size="sm" variant="ghost" className="mb-1">
                <Link to="/property/$listingNo" params={{ listingNo: row.propertyNo }}>
                  公開預覽
                </Link>
              </Button>
              <ShareButton row={row} context={context} />
            </div>
          ) : null}
        </div>
      ) : publicOffer ? (
        <Button asChild size="sm" variant="ghost">
          <Link to="/property/$listingNo" params={{ listingNo: row.propertyNo }}>
            公開預覽
          </Link>
        </Button>
      ) : null}
    </div>
  );
}
const desktopQuery = "(min-width: 64rem)";
function subscribeToLayout(onChange: () => void) {
  const media = window.matchMedia(desktopQuery);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}
const isDesktop = () => window.matchMedia(desktopQuery).matches;
const serverLayout = () => false;
export function AdminPropertyTable({
  rows,
  selected,
  disabled,
  onToggle,
  onToggleAll,
}: {
  rows: ManagedPropertySummary[];
  selected: ReadonlySet<string>;
  disabled: boolean;
  onToggle: (no: string) => void;
  onToggleAll: () => void;
}) {
  const { context, loading: contextLoading, error: shareContextError } = useAgentShareContext();
  const desktop = useSyncExternalStore(subscribeToLayout, isDesktop, serverLayout);
  const selectable = rows.filter(canSelectProperty);
  const hasPublicOffer = rows.some(
    (row) => row.offerings.sale?.status === "active" || row.offerings.rent?.status === "active",
  );
  const shareContext = contextLoading ? null : context;
  const checked = selectable.length > 0 && selectable.every((row) => selected.has(row.propertyNo));
  const any = selectable.some((row) => selected.has(row.propertyNo));
  const check = (row: ManagedPropertySummary) => (
    <input
      type="checkbox"
      aria-label={`選擇物業 ${row.propertyNo}`}
      className="h-5 w-5 accent-primary"
      checked={selected.has(row.propertyNo)}
      disabled={disabled || !canSelectProperty(row)}
      onChange={() => onToggle(row.propertyNo)}
    />
  );
  return (
    <div aria-busy={disabled}>
      {hasPublicOffer ? (
        <AgentShareTableNotice
          context={context}
          contextLoading={contextLoading}
          contextError={Boolean(shareContextError)}
        />
      ) : null}
      <label className="mb-3 flex w-fit items-center gap-2 text-sm">
        <input
          type="checkbox"
          aria-label="選擇本頁全部可管理物業"
          className="h-5 w-5 accent-primary"
          ref={(node) => {
            if (node) node.indeterminate = any && !checked;
          }}
          checked={checked}
          disabled={disabled || !selectable.length}
          onChange={onToggleAll}
        />
        選擇本頁（{selectable.length} 個可管理物業）
      </label>
      {desktop ? (
        <div
          data-admin-table-region
          role="region"
          aria-label="物業列表"
          tabIndex={0}
          className="min-w-0 overflow-x-auto rounded-xl border"
        >
          <table className="w-full text-left text-sm">
            <caption className="sr-only">樓盤管理；每個樓編一行，售租價格與狀態分開顯示</caption>
            <thead className="bg-muted/50">
              <tr>
                {["選擇", "物業", "出售", "出租", "實用面積", "更新時間", "操作"].map((text) => (
                  <th key={text} scope="col" className="whitespace-nowrap p-3 font-medium">
                    {text}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.propertyNo}
                  className={`border-t align-top ${selected.has(row.propertyNo) ? "bg-primary/5" : "hover:bg-muted/20"}`}
                >
                  <td className="p-3">{check(row)}</td>
                  <td className="p-3">
                    <Identity row={row} />
                  </td>
                  <td className="p-3">
                    <Offer offer={row.offerings.sale} />
                  </td>
                  <td className="p-3">
                    <Offer offer={row.offerings.rent} />
                  </td>
                  <td className="whitespace-nowrap p-3 tabular-nums">
                    {row.saleableArea === null ? "—" : `${row.saleableArea} 呎`}
                  </td>
                  <td className="p-3 text-xs text-muted-foreground">
                    {formatHkDateTime(row.updatedAt) ?? "—"}
                  </td>
                  <td className="p-3">
                    <Actions row={row} context={shareContext} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="space-y-3">
          {rows.map((row) => (
            <article key={row.propertyNo} className="space-y-2 rounded-xl border p-3">
              <div className="flex items-start gap-3">
                {check(row)}
                <Identity row={row} />
              </div>
              <div className="flex flex-wrap gap-6">
                {existingOfferingDeals(row.offerings).map((deal) => (
                  <div key={deal}>
                    <p className="mb-1 text-xs text-muted-foreground">
                      {deal === "sale" ? "出售" : "出租"}
                    </p>
                    <Offer offer={row.offerings[deal]} />
                  </div>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                {row.saleableArea === null ? "面積未填" : `${row.saleableArea} 實呎`} · 更新{" "}
                {formatHkDateTime(row.updatedAt) ?? "—"}
              </p>
              <MobileActions row={row} context={shareContext} />
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
