import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { callStaffServerFn } from "./staff-server-fn";

const channelId = z.string().regex(/^[A-Za-z0-9_-]{6,64}$/);

const listChannels = createServerFn({ method: "GET" }).handler(async () => {
  const { requireStaffAccess } = await import("./auth.server");
  await requireStaffAccess(getRequest(), ["admin", "manager"]);
  const { listWhatsappChannels } = await import("./whatsapp-channels.server");
  return listWhatsappChannels();
});

const updateChannel = createServerFn({ method: "POST" })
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

/**
 * Browser calls go through callStaffServerFn: it attaches the opaque staff bearer token and turns
 * a resolved 401/403/409 Response into a thrown ServerFnResponseError. Without the wrapper the
 * registry read resolved to the error body, `rows.map` threw during render and the whole settings
 * screen fell to the router error boundary.
 */
export const listAdminWhatsappChannels = () => callStaffServerFn(listChannels, {});

export const updateAdminWhatsappChannel = (data: Parameters<typeof updateChannel>[0]["data"]) =>
  callStaffServerFn(updateChannel, { data });
