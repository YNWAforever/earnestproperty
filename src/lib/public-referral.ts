import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const resolveInput = z
  .object({
    requested: z.string().max(100).nullable().optional(),
    preview: z.string().max(8).nullable().optional(),
    preload: z.boolean().optional(),
    pathname: z.string().max(500).optional(),
  })
  .strict();

export const resolvePublicReferralProfile = createServerFn({ method: "GET" })
  .inputValidator((input: unknown) => resolveInput.parse(input ?? {}))
  .handler(async ({ data }) => {
    const server = await import("./public-referral.server");
    return server.resolvePublicReferralProfileServer({
      requested: data.requested,
      preview: data.preview,
      preload: data.preload,
      pathname: data.pathname,
    });
  });

const referralEventFields = {
  agentStaffId: z.string().uuid(),
  entityType: z.enum(["listing", "shortlist", "agent_hub"]),
  listingNo: z
    .string()
    .trim()
    .max(64)
    .regex(/^[a-z0-9][a-z0-9_-]*$/i)
    .nullable()
    .optional(),
};

function refineListingRef(
  value: { entityType: "listing" | "shortlist" | "agent_hub"; listingNo?: string | null },
  context: z.RefinementCtx,
) {
  if (value.entityType === "listing" && !value.listingNo) {
    context.addIssue({ code: "custom", path: ["listingNo"], message: "listing required" });
  }
  if (value.entityType !== "listing" && value.listingNo) {
    context.addIssue({ code: "custom", path: ["listingNo"], message: "listing not allowed" });
  }
}

const clickInput = z
  .object({
    ...referralEventFields,
    eventType: z.enum(["whatsapp_click", "phone_click"]),
  })
  .strict()
  .superRefine(refineListingRef);

const openInput = z.object(referralEventFields).strict().superRefine(refineListingRef);

export const recordPublicReferralClick = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => clickInput.parse(input))
  .handler(async ({ data }) => {
    const server = await import("./public-referral.server");
    return server.recordPublicReferralClickServer({
      ...data,
      listingNo: data.listingNo ?? null,
    });
  });

export const recordPublicReferralOpen = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => openInput.parse(input))
  .handler(async ({ data }) => {
    const server = await import("./public-referral.server");
    return server.recordPublicReferralOpenServer({
      agentStaffId: data.agentStaffId,
      entityType: data.entityType,
      listingNo: data.listingNo ?? null,
    });
  });
