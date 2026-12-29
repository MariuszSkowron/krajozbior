import type { Instrumentation } from "next";

type RequestErrorContext = Parameters<Instrumentation.onRequestError>[2];

// A class name that somebody filled with text, or a digest that carries an address (redirects do),
// is not repeated in the log.
const CLASS_NAME = /^[A-Za-z_$][\w$]{0,63}$/;
const DIGEST = /^\d{1,20}(?:@E\d{1,6})?$/;

function className(error: unknown): string {
  if (!(error instanceof Error)) return "unknown error";

  return CLASS_NAME.test(error.name) ? error.name : "Error";
}

function digestOf(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("digest" in error)) return undefined;

  return typeof error.digest === "string" && DIGEST.test(error.digest) ? error.digest : undefined;
}

/**
 * One log line about an error that no code caught. `scripts/ops/server/health-report.sh` counts
 * these lines, so the event name and the `route` field are a contract with it. Only the error
 * class, the route pattern (`/places/[placeId]`), the kind and the digest: never the message, the
 * stack, the requested address, the headers or user data.
 */
export function requestErrorLine(error: unknown, context: RequestErrorContext): string {
  return JSON.stringify({
    event: "app.request_error",
    name: className(error),
    route: context.routePath.split(/[?#]/, 1)[0],
    type: context.routeType,
    digest: digestOf(error),
  });
}
