import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { callStaffServerFn } from "./staff-server-fn";

const enquiry = z.object({ inquiryId: z.string().uuid() }).strict();
const approval = enquiry.extend({
  target: z
    .object({
      eventId: z.string().uuid(),
      recipientId: z.string().uuid(),
      propertyId: z.string().uuid(),
      armId: z.string().uuid(),
      version: z.number().int().positive(),
      listing: z.string().min(1).max(80),
    })
    .strict(),
});
const preview = createServerFn({ method: "GET" })
  .inputValidator(enquiry)
  .handler(async ({ data }) => {
    const { requireStaffAccess } = await import("./auth.server");
    const actor = await requireStaffAccess(getRequest(), ["admin", "manager"]);
    if (process.env.EP_WA_PROPERTY_FOLLOWUP_ENABLED !== "true")
      throw new Response("樓盤補發功能尚未啟用。", { status: 409 });
    return {
      ...(await (
        await import("./property-followup.server")
      ).previewPropertyFollowup(data.inquiryId, actor.staffId)),
      previewOnly: process.env.VERCEL_ENV !== "production",
    };
  });
const approve = createServerFn({ method: "POST" })
  .inputValidator(approval)
  .handler(async ({ data }) => {
    const { requireStaffAccess } = await import("./auth.server");
    const actor = await requireStaffAccess(getRequest(), ["admin", "manager"]);
    if (
      process.env.VERCEL_ENV !== "production" ||
      process.env.EP_WA_PROPERTY_FOLLOWUP_ENABLED !== "true"
    )
      throw new Response("此環境未啟用樓盤補發。", { status: 403 });
    return (await import("./property-followup.server")).approvePropertyFollowup(
      data.inquiryId,
      actor.staffId,
      data.target,
    );
  });
export const reviewPropertyAlert = (inquiryId: string, current: () => boolean) =>
  callStaffServerFn(preview, { data: { inquiryId } }, current);
export const queuePropertyAlert = (data: z.infer<typeof approval>, current: () => boolean) =>
  callStaffServerFn(approve, { data }, current);
