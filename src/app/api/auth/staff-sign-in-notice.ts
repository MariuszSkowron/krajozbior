import { normalizeEmail } from "@/features/identity/domain/sign-in-throttle";
import { getAuthEnv } from "@/lib/config/env";
import { getEmailSender } from "@/lib/email/create-email-sender";
import { renderStaffSignInNoticeEmail } from "@/lib/email/staff-sign-in-notice-email";

const LOCAL_SITE_URL = "http://localhost:3000";

/**
 * E-mails the administrator who just signed in with a password, at the address of that very
 * account: the owner is the administrator, so no separate address is configured. Never throws
 * and never blocks the sign-in; a failure goes to the log as an event without the address.
 * The login route calls it after the response (`after`), once the session is issued.
 */
export async function notifyStaffSignIn(email: string, at: Date = new Date()): Promise<void> {
  try {
    const message = renderStaffSignInNoticeEmail({
      at,
      siteUrl: getAuthEnv().BETTER_AUTH_URL ?? LOCAL_SITE_URL,
    });
    const result = await getEmailSender().send({
      // The address typed at sign-in, normalized, is the account's address: Better Auth finds the account only on an exact match after lower-casing.
      to: normalizeEmail(email),
      tag: "staff_sign_in_notice",
      ...message,
    });

    if (!result.ok) {
      console.warn(
        JSON.stringify({ event: "auth.staff_sign_in_notice_failed", reason: result.reason }),
      );
    }
  } catch {
    console.warn(JSON.stringify({ event: "auth.staff_sign_in_notice_failed", reason: "error" }));
  }
}
