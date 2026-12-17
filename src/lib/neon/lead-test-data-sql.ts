/**
 * Internal verification records stay visible in the CRM lists for explicit cleanup, but they
 * are not customer demand and must not fill actionable counts or 「今日待辦」. The markers match
 * the documented L-02 dry-run: manual_test source, the '[內部測試]' contact prefix, or the
 * internal-test contact tag.
 */
export function internalTestContactSql(contact: string): string {
  return `(COALESCE(${contact}.source = 'manual_test', false) OR COALESCE(${contact}.name LIKE '[內部測試]%', false) OR COALESCE('internal-test' = ANY(${contact}.tags), false))`;
}

export function internalTestLeadSql(lead: string, contact: string): string {
  return `(${lead}.source = 'manual_test' OR ${internalTestContactSql(contact)})`;
}
