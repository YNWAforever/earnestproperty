const listings = new Map([
  ["30000000-0000-4000-8000-000000000001", "A074714"],
  ["30000000-0000-4000-8000-000000000002", "A074715"],
]);

export async function reviewPropertyAlert(inquiryId: string, current: () => boolean) {
  if (!current()) throw Error("The selected enquiry changed");
  const listing = listings.get(inquiryId);
  return {
    listing: listing ?? "",
    recipient: "張秋",
    state: listing ? "ready" : "unavailable",
    target: listing ? { listing } : null,
    previewOnly: true,
  };
}

export async function queuePropertyAlert() {
  throw Error("The browser fixture only permits previews");
}
