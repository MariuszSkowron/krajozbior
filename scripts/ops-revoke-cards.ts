// Audited operator command that takes legendary cards of one event back in a window of time
// (E6-3c, spec E6 D-E6-9 point 3). Connects as krajozbior_ops (DATABASE_OPS_URL; D-21). In ONE
// transaction: the number of cards, an entry `revoke_event_cards` of the operations audit with the
// reason (no person: the operator never learns who held a card), then the deletion. Prints a JSON
// result on stdout (no e-mails, no secrets) and short Polish hints on stderr. Exit codes:
// 0 applied/noop, 2 input error, 3 domain refusal, 1 infrastructure failure.
//
// Run with:
//   npm run ops:revoke-cards -- --event-id <uuid> --from <początek> --to <koniec> --reason "<powód>" [--operator <etykieta>] [--dry-run]
// --dry-run only counts the cards in the window (a preview for scripts/ops/deploy.ps1): it writes
// nothing, not even an audit entry; exit codes 0 and 3 as above.
// The moments are ISO 8601 with a zone, to the millisecond, e.g. 2026-05-16T17:00:00.000Z.
// The command is for taking cards back after a reported mistake and for nothing else.
import { runOpsRevokeCards } from "../src/features/events/application/ops-revoke-cards-command";
import { connectRevokeCards } from "../src/features/events/infrastructure/postgres-ops-revoke-cards";
import { getOpsEnv } from "../src/lib/config/env";

async function main() {
  const output = await runOpsRevokeCards(process.argv.slice(2), {
    getConnectionString: () => getOpsEnv().DATABASE_OPS_URL,
    connect: connectRevokeCards,
    defaultOperator: process.env.USERNAME ?? process.env.USER,
    now: () => new Date(),
  });

  for (const line of output.stdout) console.log(line);
  for (const line of output.stderr) console.error(line);
  process.exitCode = output.exitCode;
}

main().catch(() => {
  console.error("ops:revoke-cards przerwany nieoczekiwanym błędem.");
  process.exitCode = 1;
});
