import { describe, expect, it, vi } from "vitest";

import {
  AUTH_POOL_CONNECTION_TIMEOUT_MS,
  authPoolConfig,
  BetterAuthIdentityProvider,
  type Auth,
} from "@/features/identity/infrastructure/better-auth";

// SEC-3: these time limits keep a flood of sign-in requests from leaving the auth pool
// waiting without end.
describe("time limits of the auth pool", () => {
  it("gives up waiting for a connection after a few seconds", () => {
    expect(AUTH_POOL_CONNECTION_TIMEOUT_MS).toBe(5000);
    expect(authPoolConfig("postgres://auth")).toEqual({
      connectionString: "postgres://auth",
      max: 5,
      connectionTimeoutMillis: 5000,
    });
  });
});

const userId = "11111111-1111-4111-8111-111111111111";

function providerWith(api: Record<string, unknown>) {
  return new BetterAuthIdentityProvider(() => ({ api }) as unknown as Auth);
}

function signInResponse(status: number, body: unknown, cookies: string[] = []) {
  const headers = new Headers();

  for (const cookie of cookies) {
    headers.append("Set-Cookie", cookie);
  }

  return new Response(JSON.stringify(body), { status, headers });
}

const sessionOf = (role: string, lifetime: { hours: number }) => {
  const createdAt = new Date("2026-12-01T10:00:00.000Z");

  return {
    user: { id: userId, role },
    session: {
      token: "token",
      createdAt,
      expiresAt: new Date(createdAt.getTime() + lifetime.hours * 3_600_000),
    },
  };
};

describe("BetterAuthIdentityProvider.getActor", () => {
  it("maps the session user to an actor", async () => {
    const getSession = vi.fn().mockResolvedValue(sessionOf("admin", { hours: 12 }));
    const headers = new Headers({ cookie: "krajozbior.session_token=x" });

    expect(await providerWith({ getSession }).getActor(headers)).toEqual({
      id: userId,
      role: "admin",
    });
    expect(getSession).toHaveBeenCalledWith({ headers });
  });

  it("treats a session that outlives the limit of the current role as no session", async () => {
    const provider = providerWith({
      getSession: vi.fn().mockResolvedValue(sessionOf("admin", { hours: 24 * 30 })),
    });

    expect(await provider.getActor(new Headers())).toBeNull();
    expect(await provider.getActorWithSession(new Headers())).toBeNull();
  });

  it("keeps a 30-day session of a user and refuses one without dates", async () => {
    const user = sessionOf("user", { hours: 24 * 30 });

    expect(
      await providerWith({ getSession: vi.fn().mockResolvedValue(user) }).getActor(new Headers()),
    ).toEqual({ id: userId, role: "user" });
    expect(
      await providerWith({
        getSession: vi.fn().mockResolvedValue({ user: user.user, session: {} }),
      }).getActor(new Headers()),
    ).toBeNull();
  });

  it("returns null without a session", async () => {
    const provider = providerWith({ getSession: vi.fn().mockResolvedValue(null) });

    expect(await provider.getActor(new Headers())).toBeNull();
  });

  it("returns null for an unknown stored role instead of guessing one", async () => {
    const provider = providerWith({
      getSession: vi.fn().mockResolvedValue({ user: { id: userId, role: "superuser" } }),
    });

    expect(await provider.getActor(new Headers())).toBeNull();
  });
});

describe("BetterAuthIdentityProvider.getSessionEmail", () => {
  it("returns the e-mail of the session of these headers, and nothing else of the user", async () => {
    const getSession = vi.fn().mockResolvedValue({
      user: { id: userId, role: "user", email: "anna@example.test" },
    });
    const headers = new Headers({ cookie: "krajozbior.session_token=x" });

    expect(await providerWith({ getSession }).getSessionEmail(headers)).toBe("anna@example.test");
    expect(getSession).toHaveBeenCalledTimes(1);
    expect(getSession).toHaveBeenCalledWith({ headers });
  });

  it("returns null for a guest", async () => {
    const provider = providerWith({ getSession: vi.fn().mockResolvedValue(null) });

    expect(await provider.getSessionEmail(new Headers())).toBeNull();
  });

  it("asks for the session once per call, so one account never gets another's address", async () => {
    const getSession = vi.fn(async ({ headers }: { headers: Headers }) => ({
      user: { id: userId, email: `${headers.get("cookie")}@example.test` },
    }));
    const provider = providerWith({ getSession });

    expect(await provider.getSessionEmail(new Headers({ cookie: "a" }))).toBe("a@example.test");
    expect(await provider.getSessionEmail(new Headers({ cookie: "b" }))).toBe("b@example.test");
  });
});

describe("BetterAuthIdentityProvider.getAccountCreatedAt", () => {
  const accountCreated = "2026-11-20T10:00:00.000Z";

  it("returns when the account was created, not when the session was", async () => {
    const getSession = vi.fn(async ({ headers }: { headers: Headers }) => ({
      session: { createdAt: `2026-11-29T0${headers.get("cookie")}:00:00.000Z` },
      user: { id: userId, createdAt: accountCreated },
    }));
    const provider = providerWith({ getSession });

    // Two sessions of the same account (e.g. after signing in again) give the same date.
    expect(await provider.getAccountCreatedAt(new Headers({ cookie: "1" }))).toEqual(
      new Date(accountCreated),
    );
    expect(await provider.getAccountCreatedAt(new Headers({ cookie: "2" }))).toEqual(
      new Date(accountCreated),
    );
  });

  it("returns null for a guest", async () => {
    const provider = providerWith({ getSession: vi.fn().mockResolvedValue(null) });

    expect(await provider.getAccountCreatedAt(new Headers())).toBeNull();
  });
});

describe("BetterAuthIdentityProvider.signIn", () => {
  const credentials = { email: "user@demo.krajozbior.local", password: "secret-password" };

  it("returns the actor and the session cookies", async () => {
    const signInEmail = vi
      .fn()
      .mockResolvedValue(
        signInResponse(200, { user: { id: userId, role: "user" } }, [
          "krajozbior.session_token=abc",
        ]),
      );

    const result = await providerWith({ signInEmail }).signIn(credentials, new Headers());

    expect(result).toEqual({
      actor: { id: userId, role: "user" },
      setCookies: ["krajozbior.session_token=abc"],
    });
  });

  it("returns null for rejected credentials", async () => {
    const signInEmail = vi.fn().mockResolvedValue(signInResponse(401, { code: "INVALID" }));

    expect(await providerWith({ signInEmail }).signIn(credentials, new Headers())).toBeNull();
  });

  it("throws on provider failure instead of reporting wrong credentials", async () => {
    const signInEmail = vi.fn().mockResolvedValue(signInResponse(500, {}));

    await expect(providerWith({ signInEmail }).signIn(credentials, new Headers())).rejects.toThrow(
      "status 500",
    );
  });

  it("throws on a successful response without a valid actor", async () => {
    const signInEmail = vi
      .fn()
      .mockResolvedValue(signInResponse(200, { user: { id: userId, role: "superuser" } }));

    await expect(providerWith({ signInEmail }).signIn(credentials, new Headers())).rejects.toThrow(
      "valid actor",
    );
  });

  it("throws on a non-error, non-OK status", async () => {
    const signInEmail = vi.fn().mockResolvedValue(signInResponse(302, {}));

    await expect(providerWith({ signInEmail }).signIn(credentials, new Headers())).rejects.toThrow(
      "status 302",
    );
  });
});

describe("BetterAuthIdentityProvider.signInWithCode", () => {
  const credentials = { email: "a@b.test", code: "123456" };
  const body = { user: { id: userId, role: "user" } };

  function withAccount(exists: () => Promise<boolean>, response: Response) {
    const signInEmailOTP = vi.fn().mockResolvedValue(response);

    return new BetterAuthIdentityProvider(
      () => ({ api: { signInEmailOTP } }) as unknown as Auth,
      exists,
    );
  }

  it("reports a created account only when none existed before the code was accepted", async () => {
    const created = withAccount(async () => false, signInResponse(200, body));
    const existing = withAccount(async () => true, signInResponse(200, body));

    expect((await created.signInWithCode(credentials, new Headers()))?.accountCreated).toBe(true);
    expect((await existing.signInWithCode(credentials, new Headers()))?.accountCreated).toBe(false);
  });

  it("says nothing was created when the lookup fails, and returns null for a wrong code", async () => {
    const failing = withAccount(
      () => Promise.reject(new Error("db down")),
      signInResponse(200, body),
    );
    const wrong = withAccount(async () => false, signInResponse(401, {}));

    expect((await failing.signInWithCode(credentials, new Headers()))?.accountCreated).toBe(false);
    expect(await wrong.signInWithCode(credentials, new Headers())).toBeNull();
  });
});

describe("BetterAuthIdentityProvider.signOut", () => {
  const session = { user: { id: userId, role: "user" } };

  it("returns the cookies that clear the session once it is gone", async () => {
    const getSession = vi.fn().mockResolvedValueOnce(session).mockResolvedValueOnce(null);
    const signOut = vi
      .fn()
      .mockResolvedValue(
        signInResponse(200, { success: true }, ["krajozbior.session_token=; Max-Age=0"]),
      );

    expect(await providerWith({ getSession, signOut }).signOut(new Headers())).toEqual([
      "krajozbior.session_token=; Max-Age=0",
    ]);
  });

  it("succeeds when there is no session to end", async () => {
    const getSession = vi.fn().mockResolvedValue(null);
    const signOut = vi.fn().mockRejectedValue(new Error("no session"));

    expect(await providerWith({ getSession, signOut }).signOut(new Headers())).toEqual([]);
  });

  it("fails when the session survives sign-out, instead of reporting success", async () => {
    const getSession = vi.fn().mockResolvedValue(session);
    const signOut = vi.fn().mockResolvedValue(signInResponse(200, { success: true }, ["a=b"]));

    await expect(providerWith({ getSession, signOut }).signOut(new Headers())).rejects.toThrow(
      "still active",
    );
  });
});
