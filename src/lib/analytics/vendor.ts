/** GTM is eligible only on isolated public documents with manual events confirmed. */
export function validGtmContainerId(value: unknown): value is string {
  return typeof value === "string" && /^GTM-[A-Z0-9]{4,32}$/.test(value);
}
