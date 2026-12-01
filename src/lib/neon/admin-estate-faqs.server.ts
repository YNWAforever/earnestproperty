import "@tanstack/react-start/server-only";
import { queryRows, numberOrNull, stringOrEmpty, stringOrNull } from "./db.server.ts";
import { cmsRowVersionSql } from "./cms-row-version.ts";

export async function listAdminEstateFaqs(id: string, runQuery = queryRows) {
  const rows = await runQuery(
    `SELECT 'estate:' || e.slug AS scope, f.id, f.question, f.answer, f.sort_order,
            f.published, ${cmsRowVersionSql("faq", "f")} AS version
       FROM estates e LEFT JOIN faqs f ON f.scope = 'estate:' || e.slug
      WHERE e.id = $1::uuid
      ORDER BY f.sort_order, f.created_at, f.id`,
    [id],
  );
  return {
    scope: stringOrNull(rows[0]?.scope),
    faqs: rows
      .filter((row) => row.id != null)
      .map((row) => ({
        id: stringOrEmpty(row.id),
        question: stringOrEmpty(row.question),
        answer: stringOrEmpty(row.answer),
        sort_order: numberOrNull(row.sort_order) ?? 0,
        published: row.published === true,
        version: stringOrEmpty(row.version),
      })),
  };
}
