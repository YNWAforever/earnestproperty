import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { callStaffServerFn } from "./staff-server-fn";
import { z } from "zod";
import { batchRowSchema } from "../whatsapp-enquiries/link-batch-policy";

// Optional: with the channel registry live the wizard sends the channel the whole batch is for.
const channelId = z
  .string()
  .regex(/^[A-Za-z0-9_-]{6,64}$/)
  .optional();
const preview = createServerFn({ method: "POST" })
  .inputValidator(
    z
      .object({
        batchId: z.string().uuid(),
        channelId,
        rows: z.array(batchRowSchema).min(1).max(1000),
      })
      .strict(),
  )
  .handler(async ({ data }) => {
    const { requireStaffAccess } = await import("./auth.server");
    return (await import("./whatsapp-link-batches.server")).previewWhatsappLinkBatch(
      data,
      await requireStaffAccess(getRequest(), ["admin", "manager"]),
    );
  });
const commit = createServerFn({ method: "POST" })
  .inputValidator(
    z
      .object({
        batchId: z.string().uuid(),
        chunkId: z.string().uuid(),
        previewToken: z.string().uuid(),
        channelId,
        rows: z.array(batchRowSchema).min(1).max(50),
      })
      .strict(),
  )
  .handler(async ({ data }) => {
    const { requireStaffAccess } = await import("./auth.server");
    return (await import("./whatsapp-link-batches.server")).commitWhatsappLinkChunk(
      data,
      await requireStaffAccess(getRequest(), ["admin", "manager"]),
    );
  });
const read = createServerFn({ method: "GET" })
  .inputValidator(z.object({ batchId: z.string().uuid() }).strict())
  .handler(async ({ data }) => {
    const { requireStaffAccess } = await import("./auth.server");
    return (await import("./whatsapp-link-batches.server")).getWhatsappLinkBatchResult(
      data.batchId,
      await requireStaffAccess(getRequest(), ["admin", "manager"]),
    );
  });
export const previewWhatsappLinkBatch = async (
  data: {
    batchId: string;
    channelId?: string;
    rows: z.infer<typeof batchRowSchema>[];
  },
  isWorkspaceCurrent?: () => boolean,
) => callStaffServerFn(preview, { data }, isWorkspaceCurrent);
export const commitWhatsappLinkChunk = async (
  data: {
    batchId: string;
    chunkId: string;
    previewToken: string;
    channelId?: string;
    rows: z.infer<typeof batchRowSchema>[];
  },
  isWorkspaceCurrent?: () => boolean,
) => callStaffServerFn(commit, { data }, isWorkspaceCurrent);
export const getWhatsappLinkBatchResult = async (
  batchId: string,
  isWorkspaceCurrent?: () => boolean,
) => callStaffServerFn(read, { data: { batchId } }, isWorkspaceCurrent);
