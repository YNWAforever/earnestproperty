/**
 * SQL for "this phone belongs to the team, not a customer".
 *
 * A number counts as staff when, after `enquiry_notification_phone` normalisation, it equals an
 * ACTIVE colleague's `staff_users.phone`/`whatsapp`, or a live (not retired)
 * `enquiry_notification_recipients.phone` (branch-manager and copy notification numbers, which
 * may have no staff_users row). A former colleague's number counts as a customer again.
 *
 * Staff numbers still create contacts, leads and conversations (the intake triggers are
 * unchanged); readers hide them by default so they never inflate customer lists or counts.
 * Nothing here is a bound value: `phone` must be a trusted SQL expression from server code.
 */
export function staffPhoneSql(phone: string): string {
  return `COALESCE((SELECT staff_number.p IS NOT NULL AND (
      EXISTS(SELECT 1 FROM staff_users staff_member WHERE staff_member.active
        AND staff_number.p IN (enquiry_notification_phone(staff_member.phone),
          enquiry_notification_phone(staff_member.whatsapp)))
      OR EXISTS(SELECT 1 FROM enquiry_notification_recipients staff_recipient
        WHERE staff_recipient.retired_at IS NULL AND staff_recipient.phone=staff_number.p))
    FROM (SELECT enquiry_notification_phone(${phone}) AS p) staff_number),false)`;
}

/** `hide` (default) lists customers only, `show` lists everyone (flagged), `only` staff only. */
export type StaffPhoneFilter = "hide" | "show" | "only";
export const STAFF_PHONE_FILTERS: readonly StaffPhoneFilter[] = ["hide", "show", "only"];
