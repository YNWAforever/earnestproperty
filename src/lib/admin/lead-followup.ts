export function buildLeadFollowUpMessage(input: {
  name?: string | null;
  agentName?: string | null;
  listingNo?: string | null;
  listingTitle?: string | null;
}): string {
  const name = input.name?.trim();
  const agentName = input.agentName?.trim();
  const listingNo = input.listingNo?.trim();
  const listingTitle = input.listingTitle?.trim();
  const listing = [listingTitle, listingNo].filter(Boolean).join(" ");
  const greeting = name ? `${name}，你好！` : "你好！";
  const sender = agentName ? `我係晉誠地產嘅${agentName}` : "我係晉誠地產嘅代理";
  const enquiry = listing ? `你對樓盤 ${listing} 嘅查詢` : "你嘅查詢";

  return `${greeting}${sender}，想跟進${enquiry}。有咩想了解，隨時覆我就得。`;
}
