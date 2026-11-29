/**
 * Public listing identity (`property_public_groups` / `property_public_members`).
 *
 * Every offering (`properties` row) is mapped by `property_public_members` to the
 * public listing number it is advertised under. A public number is only safe to
 * treat as a canonical URL when it identifies exactly ONE active offering: live
 * groups hold up to 18 offerings, so canonicalising everything would send visitors
 * to a page that silently picked one sibling.
 *
 * These tables are created outside this repository's migrations. Every caller must
 * therefore degrade to "no public identity" when the table is missing, instead of
 * failing the page it is decorating -- see `isMissingPublicListingIdentityError`.
 *
 * Kept free of server-only imports so both the public data layer and the admin data
 * layer can share one definition of the alias rule.
 */

/** Join that exposes `pub.public_listing_no` for a `properties p` query. */
export const publicListingIdentityJoin =
  "LEFT JOIN property_public_members pub ON pub.property_id = p.id";

/**
 * `public_listing_no` column expression: the alias, or NULL when the group has more
 * than one active offering (or the offering has no alias at all).
 */
export const publicListingAliasColumns = `
  CASE
    WHEN pub.public_listing_no IS NOT NULL
      AND (
        SELECT count(*)
        FROM property_public_members sibling_member
        JOIN properties sibling_property ON sibling_property.id = sibling_member.property_id
        WHERE sibling_member.public_listing_no = pub.public_listing_no
          AND sibling_property.status = 'active'
      ) = 1
    THEN pub.public_listing_no
  END AS public_listing_no
`;

/**
 * CTE that counts active members per public number. Shared by the per-row alias
 * expression and by the admin batch-alias lookup so both apply the same rule.
 */
export const activePublicGroupCountsCte = `
  active_public_group_counts AS (
    SELECT member.public_listing_no, count(*)::int AS active_members
    FROM property_public_members member
    JOIN properties grouped_property ON grouped_property.id = member.property_id
    WHERE grouped_property.status = 'active'
    GROUP BY member.public_listing_no
  )
`;

const publicIdentityTables = ["property_public_members", "property_public_groups"];

/**
 * True when the error is Postgres reporting that the public-identity tables have
 * not been created in this environment yet (code 42P01 / undefined_table).
 */
export function isMissingPublicListingIdentityError(error: unknown): boolean {
  if (!error || typeof error !== "object" || !("code" in error) || String(error.code) !== "42P01") {
    return false;
  }
  const message =
    error instanceof Error ? error.message : "message" in error ? String(error.message ?? "") : "";
  const normalized = message.toLowerCase();
  return publicIdentityTables.some((table) => normalized.includes(table));
}
