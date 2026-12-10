/**
 * SQL for "this WhatsApp contact is only ever spam/test" (lead-quality.ts).
 *
 * True when the contact has at least one lead marked 垃圾／測試 and no unmarked lead. A real
 * customer who also has one test lead stays visible, and a contact with no lead at all is never
 * hidden. `contactId` is a SQL expression for a crm_contacts.id; it is evaluated twice.
 */
export function markedContactSql(contactId: string): string {
  return `(EXISTS(SELECT 1 FROM crm_leads marked_l WHERE marked_l.contact_id=${contactId} AND marked_l.quality IS NOT NULL) AND NOT EXISTS(SELECT 1 FROM crm_leads open_l WHERE open_l.contact_id=${contactId} AND open_l.quality IS NULL))`;
}
