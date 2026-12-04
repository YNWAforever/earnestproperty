import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
const optionalText = z.string().trim().min(1).max(160).nullable().optional();
export const trackingLinkSchema = z
  .object({
    referenceMappingId: z.string().uuid().nullable().optional(),
    placementSource: z.enum(["website", "28hse", "propertyhk", "youtube", "other"]),
    entryPointType: z.enum(["sales", "reception"]),
    // Registry channel for the new version; null/omitted picks the link-default channel.
    channelId: z
      .string()
      .regex(/^[A-Za-z0-9_-]{6,64}$/)
      .nullable()
      .optional(),
    publicListingNo: optionalText,
    propertyId: z.string().uuid().nullable().optional(),
    dealType: z.enum(["sale", "rent"]).nullable().optional(),
    requestedStaffId: z.string().uuid().nullable().optional(),
    branchId: optionalText,
    externalListingId: optionalText,
    videoId: optionalText,
    placementVerified: z.boolean().optional(),
    enabled: z.boolean(),
  })
  .strict();
const offerSchema = z
  .object({
    publicListingNo: z.string().min(1).max(160),
    propertyId: z.string().uuid(),
    dealType: z.enum(["sale", "rent"]),
    title: z.string().trim().max(160).optional(),
  })
  .strict();
export const saveWhatsappTrackingLink = createServerFn({ method: "POST" })
  .inputValidator(
    trackingLinkSchema
      .extend({
        id: z.string().uuid().optional(),
        expectedVersion: z.number().int().positive().optional(),
      })
      .strict(),
  )
  .handler(async ({ data }) => {
    const { requireStaffAccess } = await import("./auth.server");
    const actor = await requireStaffAccess(getRequest(), ["admin", "manager"]);
    return (await import("./whatsapp-enquiries.server")).saveTrackingLink(data, actor);
  });
export const resolveWhatsappLinks = createServerFn({ method: "GET" })
  .inputValidator(z.object({ offers: z.array(offerSchema).max(50) }).strict())
  .handler(async ({ data }) =>
    (await import("./whatsapp-enquiries.server")).resolveTrackingLinks(data.offers),
  );
export const searchWhatsappLinkOffers = createServerFn({ method: "GET" })
  .inputValidator(z.object({ q: z.string().trim().max(100) }).strict())
  .handler(async ({ data }) => {
    const { requireStaffAccess } = await import("./auth.server");
    await requireStaffAccess(getRequest(), ["admin", "manager"]);
    return (await import("./whatsapp-enquiries.server")).searchLinkOffers(data.q);
  });
