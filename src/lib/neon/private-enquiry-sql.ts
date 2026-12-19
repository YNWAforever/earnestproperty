/** Voided private enquiries stay in history but leave operational queues. */
export function notPrivateVoidedSql(alias: string) {
  if (!/^[a-z_]+$/.test(alias)) throw new Error("notPrivateVoidedSql: unsafe alias");
  return `to_jsonb(${alias})->>'private_voided_at' IS NULL`;
}

/** Display name that keeps credit visible after a colleague leaves. */
export function staffResultNameSql(alias: string, missing: string) {
  if (!/^[a-z_]+$/.test(alias)) throw new Error("staffResultNameSql: unsafe alias");
  if (!/^[\u4e00-\u9fffA-Za-z]+$/.test(missing))
    throw new Error("staffResultNameSql: unsafe fallback");
  const named = `COALESCE(NULLIF(trim(${alias}.name_zh), ''), NULLIF(trim(${alias}.name_en), ''))`;
  return `CASE
    WHEN ${alias}.id IS NULL THEN '${missing}'
    WHEN ${alias}.active IS NOT TRUE THEN
      CASE WHEN ${named} IS NULL THEN '前同事' ELSE ${named} || '（前同事）' END
    ELSE ${named}
  END`;
}
