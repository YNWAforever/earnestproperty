export function getPropertyDecision({ dealType, price }) {
  const isRent = dealType === "rent";
  const mortgagePrice = Number(price);
  const hasMortgagePrice = !isRent && Number.isFinite(mortgagePrice) && mortgagePrice > 0;

  return {
    intent: isRent ? "renter" : "buyer",
    inquiryLabel: isRent ? "查詢此租盤" : "查詢此售盤",
    showMortgage: !isRent,
    hasMortgagePrice,
    mortgageHref: isRent
      ? null
      : hasMortgagePrice
        ? `/mortgage?price=${mortgagePrice}`
        : "/mortgage",
    mobileCommands: isRent ? ["致電", "WhatsApp"] : ["致電", "WhatsApp", "計月供"],
  };
}

export function buildPropertyInquiryPayload({ form, propertyId, consentWhatsapp, sharedAgentId }) {
  const payload = {
    name: form.name,
    phone: form.phone,
    email: form.email,
    message: form.message,
    property_id: propertyId,
    consentWhatsapp,
  };
  // Salesman attribution: set only from the route's resolved share-link agent,
  // never from the form. The server re-validates that this id belongs to an
  // active, publicly listed agent before routing the lead to it.
  if (typeof sharedAgentId === "string" && sharedAgentId.trim()) {
    payload.shared_agent_id = sharedAgentId.trim();
  }
  return payload;
}
