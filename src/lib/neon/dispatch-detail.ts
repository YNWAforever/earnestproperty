import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { callStaffServerFn } from "./staff-server-fn";

const detail = createServerFn({ method: "POST" })
  .inputValidator(z.object({ attemptId: z.string().uuid() }).strict())
  .handler(async ({ data }) => {
    const { requireStaffAccess } = await import("./auth.server");
    const actor = await requireStaffAccess(getRequest(), ["admin", "manager", "agent"]);
    const { readDispatchDetail } = await import("../whatsapp-enquiries/dispatch-detail.server");
    return readDispatchDetail(data.attemptId, actor.staffId);
  });

export const fetchDispatchDetail = (attemptId: string) =>
  callStaffServerFn(detail, { data: { attemptId } });
