import { Link } from "@tanstack/react-router";
import { ExternalLink, Pencil } from "lucide-react";

import { AgentShareLinkButton } from "@/components/admin/AgentShareLinkButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type {
  AdminListingRow,
  AdminPropertyInput,
  AgentShareLinkContext,
} from "@/lib/neon/admin-data.types";

type ListingStatus = AdminPropertyInput["status"];

export type AdminPropertyTableProps = {
  rows: AdminListingRow[];
  statusLabels: Record<string, string>;
  mutatingId: string | null;
  shareContext: AgentShareLinkContext | null;
  /**
   * `listing_no` -> canonical public listing number. Only offerings whose public
   * number identifies a single active member appear here; everything else falls
   * back to the listing's own number (which the public page would redirect anyway).
   */
  listingAliases?: Record<string, string>;
  onStatusChange: (
    listing: AdminListingRow,
    status: AdminPropertyInput["status"],
    successLabel: string,
  ) => void;
};

/**
 * The listings table, extracted from the route so the row markup (and the per-row
 * personal share link) has one home. The route keeps filters, paging and the
 * destructive-action confirmation; this component only renders and reports the
 * action a row was asked to take.
 */
export function AdminPropertyTable({
  rows,
  statusLabels,
  mutatingId,
  shareContext,
  listingAliases = {},
  onStatusChange,
}: AdminPropertyTableProps) {
  return (
    <Table className="min-w-[920px]">
      <TableHeader>
        <TableRow>
          <TableHead className="w-[28%]">放盤</TableHead>
          <TableHead>類型</TableHead>
          <TableHead>屋苑</TableHead>
          <TableHead>代理</TableHead>
          <TableHead className="text-right">價格</TableHead>
          <TableHead>狀態</TableHead>
          <TableHead className="text-right">操作</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((listing) => (
          <ListingRow
            key={listing.id}
            listing={listing}
            publicListingNo={listingAliases[listing.listing_no] ?? null}
            statusLabels={statusLabels}
            mutatingId={mutatingId}
            shareContext={shareContext}
            onStatusChange={onStatusChange}
          />
        ))}
      </TableBody>
    </Table>
  );
}

function ListingRow({
  listing,
  publicListingNo,
  statusLabels,
  mutatingId,
  shareContext,
  onStatusChange,
}: {
  listing: AdminListingRow;
  publicListingNo: string | null;
  statusLabels: Record<string, string>;
  mutatingId: string | null;
  shareContext: AgentShareLinkContext | null;
  onStatusChange: (listing: AdminListingRow, status: ListingStatus, successLabel: string) => void;
}) {
  const terminalStatus: ListingStatus = listing.deal_type === "rent" ? "rented" : "sold";
  const terminalLabel = listing.deal_type === "rent" ? "已租" : "已售";
  const offlineMutation = `${listing.id}:offline`;
  const terminalMutation = `${listing.id}:${terminalStatus}`;
  const rowMutating = mutatingId?.startsWith(`${listing.id}:`) ?? false;
  const publicPath = publicListingNo ?? listing.listing_no;

  return (
    <TableRow>
      <TableCell>
        <Link
          to="/admin/listings/$id"
          params={{ id: listing.id }}
          className="line-clamp-2 font-medium hover:underline"
        >
          {listing.title_zh}
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <span>#{listing.listing_no}</span>
          {listing.featured ? <Badge variant="outline">精選</Badge> : null}
        </div>
      </TableCell>
      <TableCell>
        <Badge variant={listing.deal_type === "rent" ? "secondary" : "default"}>
          {listing.deal_type === "rent" ? "租" : "售"}
        </Badge>
      </TableCell>
      <TableCell className="max-w-[11rem] truncate">{listing.estate_name_zh ?? "—"}</TableCell>
      <TableCell className="max-w-[10rem] truncate">{listing.agent_name ?? "—"}</TableCell>
      <TableCell className="whitespace-nowrap text-right">{formatPrice(listing)}</TableCell>
      <TableCell>
        <Badge variant={listing.status === "active" ? "default" : "outline"}>
          {statusLabels[listing.status] ?? listing.status}
        </Badge>
      </TableCell>
      <TableCell>
        <div className="flex flex-wrap justify-end gap-1.5">
          <Button asChild variant="outline" size="sm" className="h-11 px-2 lg:h-8">
            <Link to="/admin/listings/$id" params={{ id: listing.id }}>
              <Pencil className="mr-1 h-3.5 w-3.5" />
              編輯
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm" className="h-11 px-2 lg:h-8">
            <Link to="/property/$listingNo" params={{ listingNo: publicPath }}>
              <ExternalLink className="mr-1 h-3.5 w-3.5" />
              公開預覽
            </Link>
          </Button>
          {/* A single-offering listing needs no `deal` -- the public page already
              knows whether it is sale or rent. `deal` is reserved for a real
              dual-offering listing. The public listing number is used when the
              server could resolve one, so the copied URL matches the canonical URL. */}
          <AgentShareLinkButton
            size="sm"
            listingNo={listing.listing_no}
            publicListingNo={publicListingNo}
            status={listing.status}
            context={shareContext}
            className="h-11 px-2 lg:h-8"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-11 px-2 lg:h-8"
            disabled={listing.status === "offline" || rowMutating || mutatingId === offlineMutation}
            onClick={() => onStatusChange(listing, "offline", "已下架")}
          >
            下架
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-11 px-2 lg:h-8"
            disabled={
              listing.status === terminalStatus || rowMutating || mutatingId === terminalMutation
            }
            onClick={() => onStatusChange(listing, terminalStatus, `已標記為${terminalLabel}`)}
          >
            {terminalLabel}
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
}

function formatPrice(listing: AdminListingRow) {
  if (listing.deal_type === "rent") {
    return listing.rent ? `$${Number(listing.rent).toLocaleString()}` : "—";
  }
  return listing.price ? `$${(Number(listing.price) / 1_000_000).toFixed(2)}M` : "—";
}
