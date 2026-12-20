import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const resolveInput = z
  .object({
    requested: z.string().max(100).nullable().optional(),
    pathname: z.string().max(500).optional(),
  })
  .strict();

export const resolvePublicReferralProfile = createServerFn({ method: "GET" })
  .inputValidator((input: unknown) => resolveInput.parse(input ?? {}))
  .handler(async ({ data }) => {
    const server = await import("./public-referral.server");
    return server.resolvePublicReferralProfileServer({
      requested: data.requested,
      pathname: data.pathname,
    });
  });

const clickInput = z
  .object({
    agentStaffId: z.string().uuid(),
    eventType: z.enum(["whatsapp_click", "phone_click"]),
    entityType: z.enum(["listing", "shortlist", "agent_hub"]),
    listingNo: z
      .string()
      .trim()
      .max(64)
      .regex(/^[a-z0-9][a-z0-9_-]*$/i)
      .nullable()
      .optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.entityType === "listing" && !value.listingNo) {
      context.addIssue({ code: "custom", path: ["listingNo"], message: "listing required" });
    }
    if (value.entityType !== "listing" && value.listingNo) {
      context.addIssue({ code: "custom", path: ["listingNo"], message: "listing not allowed" });
    }
  });

export const recordPublicReferralClick = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => clickInput.parse(input))
  .handler(async ({ data }) => {
    const server = await import("./public-referral.server");
    return server.recordPublicReferralClickServer({
      ...data,
      listingNo: data.listingNo ?? null,
    });
  });
