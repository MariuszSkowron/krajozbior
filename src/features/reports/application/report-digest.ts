import type { EmailSender } from "@/lib/email/email-sender";
import { renderReportDigestEmail } from "@/lib/email/report-digest-email";

// The daily e-mail to the team about new reports (D-77). This module is the whole run, with the
// database, the address directory and the mail provider as ports, so a test can use fakes. The
// run holds no clock and no date: the database decides the day, the hour and what is new.
//
// What leaves the service: the name of the organization, two numbers and a link. Never the text
// of a report, never the label of an author. Every message goes to ONE address (no list of
// recipients, no copies). Nothing here logs an address, a name or the text of an error.

export type DigestClaim = Readonly<{
  digestId: string;
  organizationId: string;
  organizationName: string;
  newCount: number;
  openCount: number;
}>;

export type DigestClaimResult = Readonly<{
  claims: readonly DigestClaim[];
  /** Organizations left for tomorrow because they did not fit in the daily limit. */
  skipped: number;
  /** The most recipients of any skipped organization (0 when none was skipped). */
  maxOrgRecipients: number;
}>;

export interface ReportDigestRepository {
  /** Takes the day for every organization that has something new (none before 7:00 Polish time). */
  claim(dailyMax: number): Promise<DigestClaimResult>;
  /** Ids of the members who did not turn the message off; empty unless the digest is `sending`. */
  recipientIds(digestId: string): Promise<readonly string[]>;
  /** Ends the digest as `sent` or `failed`; false when it was not `sending`. */
  finish(
    digestId: string,
    counts: Readonly<{ recipients: number; delivered: number; failed: number }>,
  ): Promise<boolean>;
}

export interface DigestAddressDirectory {
  /** Addresses of the existing accounts with a confirmed address (no names, nothing else). */
  addressesOf(userIds: readonly string[]): Promise<readonly string[]>;
}

export type DigestLogFields = Readonly<Record<string, number | string>>;

export type ReportDigestDeps = Readonly<{
  repository: ReportDigestRepository;
  addresses: DigestAddressDirectory;
  emailSender: EmailSender;
  /** Public address of the site, for the link in the message. */
  siteUrl: string;
  dailyMax: number;
  log: (event: string, fields?: DigestLogFields) => void;
}>;

export type ReportDigestSummary = Readonly<{
  organizations: number;
  messages: number;
  failed: number;
  skipped: number;
}>;

async function deliver(
  deps: ReportDigestDeps,
  claim: DigestClaim,
): Promise<{ delivered: number; failed: number; recipients: number }> {
  const ids = await deps.repository.recipientIds(claim.digestId);
  const addresses = [...new Set((await deps.addresses.addressesOf(ids)).map((a) => a.trim()))];
  const email = renderReportDigestEmail({
    organizationId: claim.organizationId,
    organizationName: claim.organizationName,
    newCount: claim.newCount,
    openCount: claim.openCount,
    siteUrl: deps.siteUrl,
  });
  let delivered = 0;
  let failed = 0;

  // One message per address; a failure of one does not stop the others.
  for (const to of addresses) {
    try {
      const result = await deps.emailSender.send({ to, tag: "report_digest", ...email });

      if (result.ok) {
        delivered += 1;
      } else {
        failed += 1;
      }
    } catch {
      failed += 1;
    }
  }

  return { delivered, failed, recipients: addresses.length };
}

export async function runReportDigest(deps: ReportDigestDeps): Promise<ReportDigestSummary> {
  const { claims, skipped, maxOrgRecipients } = await deps.repository.claim(deps.dailyMax);
  let messages = 0;
  let failed = 0;

  if (skipped > 0) {
    deps.log("report_digest.cap_reached", { skipped, max_org_recipients: maxOrgRecipients });

    if (maxOrgRecipients > deps.dailyMax) {
      deps.log("report_digest.org_exceeds_cap", { max_org_recipients: maxOrgRecipients });
    }
  }

  for (const claim of claims) {
    const counts = await deliver(deps, claim);

    messages += counts.delivered;
    failed += counts.failed;
    // The database sets the end state from the counts: nobody delivered means `failed`, and the
    // reports wait for the next successful digest. There is no retry on the same day.
    await deps.repository.finish(claim.digestId, counts);
  }

  const summary = { organizations: claims.length, messages, failed, skipped };

  deps.log("report_digest.done", { ...summary, skipped_cap: skipped });

  return summary;
}

// ---- the command: the run plus a failure that cannot leak ----

export type ReportDigestRuntime = ReportDigestDeps & Readonly<{ close: () => Promise<void> }>;

/**
 * What a failure may show: the name of an event and, at most, a SQLSTATE code or the names of
 * wrong settings. Never `error.message` (the database driver can quote a parameter, which may
 * be an address) and never the error object.
 */
export function describeDigestFailure(error: unknown): DigestLogFields & { event: string } {
  const { name, code, invalidNames } = (error ?? {}) as {
    name?: unknown;
    code?: unknown;
    invalidNames?: unknown;
  };

  if (name === "ServerConfigError" && Array.isArray(invalidNames)) {
    return {
      event: "report_digest.config_error",
      names: invalidNames.filter((item): item is string => typeof item === "string").join(","),
    };
  }

  if (name === "UnsafeDatabaseRoleError") {
    return { event: "report_digest.unsafe_role" };
  }

  if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) {
    return { event: "report_digest.db_error", code };
  }

  return { event: "report_digest.error" };
}

/** Runs the digest for the command; returns the exit code (0 also when delivery partly failed). */
export async function executeReportDigest(options: {
  enabled: boolean;
  create: () => Promise<ReportDigestRuntime>;
  write: (line: string) => void;
}): Promise<number> {
  const line = (event: string, fields: DigestLogFields = {}) =>
    options.write(JSON.stringify({ event, ...fields }));

  if (!options.enabled) {
    line("report_digest.disabled");

    return 0;
  }

  let runtime: ReportDigestRuntime | undefined;

  try {
    runtime = await options.create();
    await runReportDigest({ ...runtime, log: line });

    return 0;
  } catch (error) {
    const { event, ...fields } = describeDigestFailure(error);

    line(event, fields);

    return 1;
  } finally {
    try {
      await runtime?.close();
    } catch {
      // Closing the connection is not worth a second line.
    }
  }
}
