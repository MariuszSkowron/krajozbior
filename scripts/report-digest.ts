// Operator command: the daily e-mail to the teams about new reports of a problem with a place.
// A systemd timer runs it once a day (scripts/ops/server/report-digest.sh); it can also be run by
// hand: a second run on the same day sends nothing, because the database takes the day once per
// organization. Connects as krajozbior_auth through DATABASE_AUTH_URL, which also reads the
// addresses of the members; the product tables are reached only through three database functions.
//
// Settings: DATABASE_AUTH_URL, BETTER_AUTH_URL (the link in the message) and the mail settings
// (EMAIL_TRANSPORT, BREVO_API_KEY, EMAIL_FROM). NOT the session secret: this command does not
// read the sign-in settings at all. Off unless FEATURE_REPORT_DIGEST=true.
//
// Output: JSON lines with an event name and numbers; never an address, a name, a value of the
// configuration or the text of an error (see describeDigestFailure).
//
// Run with: npm run reports:digest
import { Pool } from "pg";

import {
  executeReportDigest,
  type ReportDigestRuntime,
} from "../src/features/reports/application/report-digest";
import { REPORT_DIGEST_DAILY_MAX } from "../src/features/reports/domain/digest";
import {
  postgresDigestAddresses,
  postgresReportDigestRepository,
} from "../src/features/reports/infrastructure/postgres-report-digest-repository";
import { isReportDigestEnabled, parseReportDigestEnv } from "../src/lib/config/env";
import { assertSafeDatabaseRole } from "../src/lib/db/role-guard";
import { createEmailSender } from "../src/lib/email/create-email-sender";

async function createRuntime(): Promise<ReportDigestRuntime> {
  const env = parseReportDigestEnv(process.env);
  // Mail settings are read before the pool opens, so a settings error leaves nothing to close.
  const emailSender = createEmailSender();
  const pool = new Pool({
    connectionString: env.DATABASE_AUTH_URL,
    max: 2,
    connectionTimeoutMillis: 5000,
  });

  try {
    // The same guard as the sign-in pool: a role that could skip row policies never runs this.
    await assertSafeDatabaseRole(async (sql) => (await pool.query(sql)).rows[0], "krajozbior_auth");
  } catch (error) {
    await pool.end();
    throw error;
  }

  return {
    repository: postgresReportDigestRepository(pool),
    addresses: postgresDigestAddresses(pool),
    emailSender,
    siteUrl: env.BETTER_AUTH_URL,
    dailyMax: REPORT_DIGEST_DAILY_MAX,
    log: () => undefined,
    close: () => pool.end(),
  };
}

executeReportDigest({
  enabled: isReportDigestEnabled(),
  create: createRuntime,
  write: (line) => console.log(line),
}).then((code) => {
  process.exitCode = code;
});
