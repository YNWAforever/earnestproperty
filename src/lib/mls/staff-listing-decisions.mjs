import { normalizeDecimal } from "./ingestion-contract.mjs";

// Current index and detail captures carry observation times, never an effective time
// for a specific price or status change. They cannot supersede a confirmed staff
// decision. A status row written by the pipeline itself (absence review, operator
// publication) has no staff actor, so a returning source ad may supersede it; without
// that distinction a delisted advert could never be relisted.
export async function readStaffListingDecisions(q, propertyId) {
  const rows = await q(
    `WITH target AS (
    SELECT p.id,p.deal_type::text AS deal,m.public_listing_no FROM properties p
    LEFT JOIN property_public_members m ON m.property_id=p.id WHERE p.id=$1
  ), members AS (
    SELECT p.id FROM target t JOIN property_public_members m USING(public_listing_no)
    JOIN properties p ON p.id=m.property_id AND p.deal_type::text=t.deal
    UNION SELECT id FROM target
  ), edits AS (
    SELECT a.created_at,a.id,field.name AS field,
      CASE WHEN a.action='property.manage' THEN a.metadata->'patch'->>field.name
           ELSE a.metadata->'after'->>field.name END AS value
    FROM audit_logs a CROSS JOIN target t CROSS JOIN LATERAL
      (VALUES ('status'),(CASE t.deal WHEN 'rent' THEN 'rent' ELSE 'price' END)) field(name)
    WHERE (a.action IN ('property.status','property.price','property.rent','property.update')
      AND a.actor_id IS NOT NULL
      AND a.subject_id IN (SELECT id FROM members) AND a.metadata->'after' ? field.name
      AND a.metadata->'before'->field.name IS DISTINCT FROM a.metadata->'after'->field.name)
      OR (a.action='property.manage' AND a.metadata->>'propertyNo'=t.public_listing_no
       AND a.metadata->>'scope' IN ('shared','all',t.deal) AND a.metadata->'patch' ? field.name)
  ), latest AS (
    SELECT DISTINCT ON(field) field,value FROM edits ORDER BY field,created_at DESC,id DESC
  ) SELECT field,value FROM latest WHERE value IS NOT NULL
  UNION SELECT f.field_name,coalesce(f.override_value,f.last_published_value)#>>'{}'
    FROM property_sync_fields f JOIN members m ON m.id=f.property_id CROSS JOIN target t
    WHERE (f.active_override OR f.selection_reason='manual_override') AND f.field_name IN ('status',CASE t.deal WHEN 'rent' THEN 'rent' ELSE 'price' END)
  UNION SELECT e.key,e.value FROM target t JOIN admin_property_overrides o ON o.property_no=t.public_listing_no
    CROSS JOIN LATERAL jsonb_each_text(o.shared || CASE t.deal WHEN 'rent' THEN o.rent ELSE o.sale END) e
    WHERE e.key IN ('status',CASE t.deal WHEN 'rent' THEN 'rent' ELSE 'price' END)`,
    [propertyId],
  );
  return rows.filter(
    ({ field, value }) =>
      value != null &&
      (field !== "status" || ["offline", "inactive", "sold", "rented", "archived"].includes(value)),
  );
}

// Public representative ranking selects the page to render. It cannot establish which
// of multiple same-deal inventory rows a different source asking price belongs to.
export async function ambiguousOfferingPrice(q, propertyId, proposed) {
  const [row] = await q(
    `SELECT p.deal_type::text AS deal, (count(peer.id) FILTER (WHERE peer.status<>'draft'))::int AS candidates,
    array_agg(DISTINCT CASE p.deal_type WHEN 'sale' THEN peer.price ELSE peer.rent END)
      FILTER (WHERE peer.status='active') AS active_asks
    FROM properties p JOIN property_public_members m ON p.id=m.property_id
    JOIN property_public_members pm USING(public_listing_no)
    JOIN properties peer ON peer.id=pm.property_id AND peer.deal_type=p.deal_type
    WHERE p.id=$1 GROUP BY p.id,p.deal_type`,
    [propertyId],
  );
  if (!row || row.candidates < 2) return false;
  const field = row.deal === "rent" ? "rent" : "price";
  if (!Object.hasOwn(proposed, field)) return false;
  return (row.active_asks ?? []).some(
    (ask) => ask != null && normalizeDecimal(ask) !== normalizeDecimal(proposed[field]),
  );
}

export function staffDecisionConflicts(decisions, proposed) {
  return [
    ...new Set(
      decisions
        .filter(
          ({ field, value }) =>
            Object.hasOwn(proposed, field) &&
            (field === "status"
              ? proposed[field] !== value
              : normalizeDecimal(proposed[field]) !== normalizeDecimal(value)),
        )
        .map(({ field }) => field),
    ),
  ];
}
