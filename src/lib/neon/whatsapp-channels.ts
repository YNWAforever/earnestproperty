import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";

const channelId = z.string().regex(/^[A-Za-z0-9_-]{6,64}$/);

export const listAdminWhatsappChannels = createServerFn({ method: "GET" }).handler(async () => {
  const { requireStaffAccess } = await import("./auth.server");
  await requireStaffAccess(getRequest(), ["admin", "manager"]);
  const { listWhatsappChannels } = await import("./whatsapp-channels.server");
  return listWhatsappChannels();
});

export const updateAdminWhatsappChannel = createServerFn({ method: "POST" })
  .inputValidator(
    z
      .object({
        channelId,
        label: z.string().trim().min(1).max(120).optional(),
        waPhone: z.string().trim().max(20).nullable().optional(),
        managerStaffId: z.string().uuid().nullable().optional(),
        enabled: z.boolean().optional(),
        isLinkDefault: z.boolean().optional(),
        serviceAutomation: z.boolean().optional(),
        sortOrder: z.number().int().min(0).max(999).optional(),
      })
      .strict(),
  )
  .handler(async ({ data }) => {
    const { requireStaffAccess } = await import("./auth.server");
    const actor = await requireStaffAccess(getRequest(), ["admin", "manager"]);
    const { updateWhatsappChannel } = await import("./whatsapp-channels.server");
    return updateWhatsappChannel(actor, data);
  });
