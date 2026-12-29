import { afterEach, describe, expect, it, vi } from "vitest";

import { onRequestError } from "@/instrumentation";

afterEach(() => vi.restoreAllMocks());

const REQUEST = {
  path: "/places/1?email=anna@example.com&token=secret-token",
  method: "GET",
  headers: { cookie: "session=secret-cookie", "x-real-ip": "192.0.2.10" },
};
const CONTEXT = {
  routerKind: "App Router",
  routePath: "/places/[placeId]",
  routeType: "render",
  revalidateReason: undefined,
} as const;

async function logged(
  error: unknown,
  context: Parameters<typeof onRequestError>[2] = CONTEXT,
): Promise<string> {
  const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);

  await onRequestError(error, REQUEST, context);

  expect(spy).toHaveBeenCalledOnce();
  expect(spy.mock.calls[0]).toHaveLength(1);

  return String(spy.mock.calls[0]?.[0]);
}

describe("onRequestError", () => {
  it("logs one JSON line with the class, the route pattern, the kind and the digest", async () => {
    const line = await logged(Object.assign(new TypeError("boom"), { digest: "1234567890" }));

    expect(line).not.toContain("\n");
    expect(JSON.parse(line)).toEqual({
      event: "app.request_error",
      name: "TypeError",
      route: "/places/[placeId]",
      type: "render",
      digest: "1234567890",
    });
  });

  it("never logs the message, the stack, the address with parameters or the headers", async () => {
    const line = await logged(new Error("select * from visits where email = 'anna@example.com'"));

    for (const secret of ["anna@", "secret-", "select", "192.0.2.10", "?", " at "]) {
      expect(line).not.toContain(secret);
    }
  });

  it("does not repeat a class name or a digest that is not a plain identifier", async () => {
    const error = Object.assign(new Error("x"), {
      name: "anna@example.com failed",
      digest: "NEXT_REDIRECT;replace;/login?email=anna@example.com;307;",
    });

    expect(JSON.parse(await logged(error))).toEqual({
      event: "app.request_error",
      name: "Error",
      route: "/places/[placeId]",
      type: "render",
    });
  });

  it("describes a thrown value that is not an error", async () => {
    expect(JSON.parse(await logged("secret"))).toMatchObject({ name: "unknown error" });
  });

  it("drops the parameters if the route ever carries them", async () => {
    const line = await logged(new Error("x"), { ...CONTEXT, routePath: "/login?email=anna" });

    expect(JSON.parse(line)).toMatchObject({ route: "/login" });
  });
});
