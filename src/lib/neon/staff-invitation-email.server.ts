import "@tanstack/react-start/server-only";

import nodemailer from "nodemailer";
import { z } from "zod";
import { StaffIdentityProviderError } from "./staff-identity-provider.server.ts";
import type { ProviderInvitation } from "./staff-identity-provider.types.ts";

const address = z.string().email();
const site = "https://www.earnestproperty.com";

export async function sendStaffInvitationEmail({
  email,
}: {
  email: string;
}): Promise<ProviderInvitation> {
  const host = process.env.STAFF_SMTP_HOST;
  const port = Number(process.env.STAFF_SMTP_PORT || 465);
  const user = process.env.STAFF_SMTP_USER;
  const pass = process.env.STAFF_SMTP_SECRET;
  const from = process.env.STAFF_INVITATION_FROM;
  if (
    !host ||
    !user ||
    !pass ||
    !from ||
    !address.safeParse(from).success ||
    ![465, 587].includes(port)
  ) {
    throw new StaffIdentityProviderError("PROVIDER_CAPABILITY_UNAVAILABLE", 503);
  }
  if (!address.safeParse(email).success)
    throw new StaffIdentityProviderError("PROVIDER_INVALID_REQUEST", 400);

  const smtp = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    requireTLS: true,
    auth: { user, pass },
    connectionTimeout: 10000,
    socketTimeout: 15000,
    greetingTimeout: 10000,
  });
  const verify = new URL("/auth/email-verification", site);
  verify.searchParams.set("email", email);
  const text = [
    "同事你好，",
    "",
    "晉誠地產邀請你啟用職員後台帳戶。請用收到此信的電郵地址完成以下步驟。",
    "",
    `1. 到 ${site}/auth/sign-up 註冊，輸入你的姓名、此電郵地址，並自行設定密碼。`,
    `2. 登入服務會另寄一封驗證碼電郵。請在 ${verify.href} 輸入驗證碼。如驗證碼已過期，可在同一頁要求重寄。`,
    `3. 驗證後，到 ${site}/auth/sign-in 以此電郵及密碼登入職員後台。`,
    "",
    "如已經註冊，請直接完成電郵驗證及登入。如遇到問題，請聯絡分行主管。",
    "",
    "晉誠地產",
  ].join("\n");
  try {
    const result = await smtp.sendMail({
      from: { name: "晉誠地產", address: from },
      to: { name: "", address: email },
      subject: "晉誠地產｜請設定密碼並啟用職員後台帳戶",
      text,
    });
    if (
      !result.accepted.some((recipient) => String(recipient).toLowerCase() === email.toLowerCase())
    ) {
      throw new Error("Recipient was not accepted");
    }
    return { state: "sent", expiresAt: null };
  } catch {
    throw new StaffIdentityProviderError("PROVIDER_UNAVAILABLE", 503);
  } finally {
    smtp.close();
  }
}
