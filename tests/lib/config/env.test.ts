import { describe, expect, it, vi } from "vitest";

import {
  isEventsAnnounceEnabled,
  isPlaceReportsEnabled,
  isReportDigestEnabled,
  parseReportDigestEnv,
  mediaRootWarning,
  parseAuthEnv,
  parseMediaEnv,
  parseMigrationEnv,
  parseOpsEnv,
  parsePlaceReportsEnv,
  parseServerEnv,
  ServerConfigError,
} from "@/lib/config/env";

describe("parseServerEnv", () => {
  it("accepts a PostgreSQL connection URL", () => {
    const env = parseServerEnv({
      DATABASE_URL: "postgres://krajozbior:secret@localhost:5432/krajozbior",
    });

    expect(env.DATABASE_URL).toBe("postgres://krajozbior:secret@localhost:5432/krajozbior");
  });

  it("names the missing variable without echoing any value", () => {
    const error = getError(() => parseServerEnv({}));

    expect(error).toBeInstanceOf(ServerConfigError);
    expect(error.message).toBe("Invalid server configuration: DATABASE_URL");
  });

  it("rejects a non-PostgreSQL URL and does not include it in the message", () => {
    const value = "mysql://user:hunter2@db.internal/krajozbior";
    const error = getError(() => parseServerEnv({ DATABASE_URL: value }));

    expect(error).toBeInstanceOf(ServerConfigError);
    expect(error.message).not.toContain("hunter2");
    expect(error.message).not.toContain("db.internal");
  });
});

describe("parseAuthEnv", () => {
  const secret = "s".repeat(32);
  const DATABASE_AUTH_URL = "postgres://krajozbior_auth:secret@localhost:5432/krajozbior";

  it("reads the global daily limit of sign-in codes as a positive whole number", () => {
    const base = { DATABASE_AUTH_URL, BETTER_AUTH_SECRET: secret };

    expect(parseAuthEnv({ ...base, OTP_GLOBAL_DAILY_LIMIT: "500" }).OTP_GLOBAL_DAILY_LIMIT).toBe(
      500,
    );
    expect(parseAuthEnv(base).OTP_GLOBAL_DAILY_LIMIT).toBeUndefined();
    for (const value of ["0", "-1", "1.5", "abc", "99999999"]) {
      expect(() => parseAuthEnv({ ...base, OTP_GLOBAL_DAILY_LIMIT: value })).toThrow(
        ServerConfigError,
      );
    }
  });

  it("reads the daily share of sign-in codes for new addresses as a positive whole number", () => {
    const base = { DATABASE_AUTH_URL, BETTER_AUTH_SECRET: secret };

    expect(
      parseAuthEnv({ ...base, OTP_NEW_ACCOUNT_DAILY_LIMIT: "80" }).OTP_NEW_ACCOUNT_DAILY_LIMIT,
    ).toBe(80);
    expect(parseAuthEnv(base).OTP_NEW_ACCOUNT_DAILY_LIMIT).toBeUndefined();
    for (const value of ["0", "-1", "1.5", "abc", "99999999"]) {
      expect(() => parseAuthEnv({ ...base, OTP_NEW_ACCOUNT_DAILY_LIMIT: value })).toThrow(
        ServerConfigError,
      );
    }
  });

  it("accepts the auth connection and a long enough secret with an optional base URL", () => {
    expect(parseAuthEnv({ DATABASE_AUTH_URL, BETTER_AUTH_SECRET: secret })).toEqual({
      DATABASE_AUTH_URL,
      BETTER_AUTH_SECRET: secret,
    });
    expect(
      parseAuthEnv({
        DATABASE_AUTH_URL,
        BETTER_AUTH_SECRET: secret,
        BETTER_AUTH_URL: "https://krajozbior.example",
      }),
    ).toMatchObject({ BETTER_AUTH_URL: "https://krajozbior.example" });
  });

  it("requires its own auth connection instead of falling back to DATABASE_URL", () => {
    const error = getError(() =>
      parseAuthEnv({
        DATABASE_URL: "postgres://krajozbior_app:secret@localhost:5432/krajozbior",
        BETTER_AUTH_SECRET: secret,
      }),
    );

    expect(error.message).toBe("Invalid server configuration: DATABASE_AUTH_URL");
  });

  it("names a missing or short secret without echoing its value", () => {
    const missing = getError(() => parseAuthEnv({ DATABASE_AUTH_URL }));
    const short = getError(() =>
      parseAuthEnv({ DATABASE_AUTH_URL, BETTER_AUTH_SECRET: "too-short-hunter2" }),
    );

    expect(missing.message).toBe("Invalid server configuration: BETTER_AUTH_SECRET");
    expect(short.message).toBe("Invalid server configuration: BETTER_AUTH_SECRET");
    expect(short.message).not.toContain("hunter2");
  });

  it("rejects a base URL that is not http(s)", () => {
    const error = getError(() =>
      parseAuthEnv({
        DATABASE_AUTH_URL,
        BETTER_AUTH_SECRET: secret,
        BETTER_AUTH_URL: "ftp://krajozbior.example",
      }),
    );

    expect(error.message).toBe("Invalid server configuration: BETTER_AUTH_URL");
  });
});

describe("parseAuthEnv in production (issue #39)", () => {
  const base = {
    NODE_ENV: "production",
    DATABASE_AUTH_URL: "postgres://krajozbior_auth:secret@db.internal:5432/krajozbior",
    BETTER_AUTH_SECRET: "s".repeat(32),
  };

  it("rejects an http address, which would drop the Secure cookie attribute", () => {
    const error = getError(() =>
      parseAuthEnv({
        ...base,
        BETTER_AUTH_URL: "http://krajozbior.example",
        AUTH_CLIENT_IP_HEADER: "x-real-ip",
      }),
    );

    expect(error).toBeInstanceOf(ServerConfigError);
    expect(error.message).toBe("Invalid server configuration: BETTER_AUTH_URL");
  });

  it("requires the public address", () => {
    expect(getError(() => parseAuthEnv(base)).message).toBe(
      "Invalid server configuration: BETTER_AUTH_URL",
    );
  });

  it("requires the client-IP header for a public address", () => {
    const error = getError(() =>
      parseAuthEnv({ ...base, BETTER_AUTH_URL: "https://krajozbior.example" }),
    );

    expect(error.message).toBe("Invalid server configuration: AUTH_CLIENT_IP_HEADER");
  });

  it("accepts https with a client-IP header", () => {
    expect(
      parseAuthEnv({
        ...base,
        BETTER_AUTH_URL: "https://krajozbior.example",
        AUTH_CLIENT_IP_HEADER: "cf-connecting-ip",
      }),
    ).toMatchObject({
      BETTER_AUTH_URL: "https://krajozbior.example",
      AUTH_CLIENT_IP_HEADER: "cf-connecting-ip",
    });
  });

  it.each(["http://127.0.0.1:3000", "http://localhost:3000", "http://[::1]:3000"])(
    "allows a local production build over %s",
    (url) => {
      expect(parseAuthEnv({ ...base, BETTER_AUTH_URL: url })).toMatchObject({
        BETTER_AUTH_URL: url,
      });
    },
  );

  it("keeps http allowed outside production", () => {
    expect(
      parseAuthEnv({
        ...base,
        NODE_ENV: "development",
        BETTER_AUTH_URL: "http://krajozbior.example",
      }),
    ).toMatchObject({ BETTER_AUTH_URL: "http://krajozbior.example" });
  });

  it("rejects an unsupported client-IP header", () => {
    const error = getError(() =>
      parseAuthEnv({
        ...base,
        BETTER_AUTH_URL: "https://krajozbior.example",
        AUTH_CLIENT_IP_HEADER: "forwarded",
      }),
    );

    expect(error.message).toBe("Invalid server configuration: AUTH_CLIENT_IP_HEADER");
  });
});

describe("parseMigrationEnv", () => {
  it("reads only the migration connection", () => {
    const url = "postgres://krajozbior_owner:secret@localhost:5432/krajozbior";

    expect(parseMigrationEnv({ DATABASE_MIGRATION_URL: url })).toEqual({
      DATABASE_MIGRATION_URL: url,
    });
    expect(getError(() => parseMigrationEnv({ DATABASE_URL: url })).message).toBe(
      "Invalid server configuration: DATABASE_MIGRATION_URL",
    );
  });
});

describe("parseOpsEnv", () => {
  it("reads only the operator connection and names a missing one without its value", () => {
    const url = "postgres://krajozbior_ops:secret@localhost:5432/krajozbior";

    expect(parseOpsEnv({ DATABASE_OPS_URL: url })).toEqual({ DATABASE_OPS_URL: url });
    expect(getError(() => parseOpsEnv({ DATABASE_MIGRATION_URL: url })).message).toBe(
      "Invalid server configuration: DATABASE_OPS_URL",
    );
  });
});

describe("MEDIA_ROOT (E4 5.11.1)", () => {
  it("is optional and accepts an absolute path", () => {
    expect(parseMediaEnv({})).toEqual({});
    expect(parseMediaEnv({ MEDIA_ROOT: "  " })).toEqual({});
    expect(parseMediaEnv({ MEDIA_ROOT: "/var/lib/krajozbior/media" })).toEqual({
      MEDIA_ROOT: "/var/lib/krajozbior/media",
    });
  });

  it("rejects a relative path or one with .. and names only the variable", () => {
    for (const value of ["media", "./media", "/var/../etc"]) {
      expect(getError(() => parseMediaEnv({ MEDIA_ROOT: value })).message).toBe(
        "Invalid server configuration: MEDIA_ROOT",
      );
    }
  });

  it("says nothing when MEDIA_ROOT is unset or the directory is fine", () => {
    const inspect = vi.fn(() => "ok" as const);

    expect(mediaRootWarning({}, inspect)).toBeNull();
    expect(inspect).not.toHaveBeenCalled();
    expect(mediaRootWarning({ MEDIA_ROOT: "/var/lib/krajozbior/media" }, inspect)).toBeNull();
  });

  it.each(["missing", "not-directory", "unreadable", "wrong-owner"] as const)(
    "returns one warning line, not an error, when the directory is %s",
    (state) => {
      const warning = mediaRootWarning({ MEDIA_ROOT: "/var/lib/krajozbior/media" }, () => state);

      expect(warning).toContain(state);
      expect(warning).not.toContain("\n");
      expect(warning).not.toContain("/var/lib");
    },
  );

  it("warns, instead of throwing, for a MEDIA_ROOT that is not an absolute path", () => {
    const warning = mediaRootWarning({ MEDIA_ROOT: "media" }, () => "ok");

    expect(warning).toContain("not an absolute path");
  });
});

describe("the switch of announcing events (EVENTS_ANNOUNCE_ENABLED)", () => {
  it("is off unless the value is exactly true", () => {
    expect(isEventsAnnounceEnabled({})).toBe(false);
    expect(isEventsAnnounceEnabled({ EVENTS_ANNOUNCE_ENABLED: "" })).toBe(false);
    expect(isEventsAnnounceEnabled({ EVENTS_ANNOUNCE_ENABLED: "false" })).toBe(false);
    expect(isEventsAnnounceEnabled({ EVENTS_ANNOUNCE_ENABLED: "1" })).toBe(false);
    expect(isEventsAnnounceEnabled({ EVENTS_ANNOUNCE_ENABLED: "TRUE" })).toBe(false);
    expect(isEventsAnnounceEnabled({ EVENTS_ANNOUNCE_ENABLED: "true" })).toBe(true);
    expect(isEventsAnnounceEnabled({ EVENTS_ANNOUNCE_ENABLED: " true " })).toBe(true);
  });
});

describe("the daily e-mail about new reports (reports:digest)", () => {
  it("is off unless the value is exactly true", () => {
    expect(isReportDigestEnabled({})).toBe(false);
    expect(isReportDigestEnabled({ FEATURE_REPORT_DIGEST: "" })).toBe(false);
    expect(isReportDigestEnabled({ FEATURE_REPORT_DIGEST: "false" })).toBe(false);
    expect(isReportDigestEnabled({ FEATURE_REPORT_DIGEST: "TRUE" })).toBe(false);
    expect(isReportDigestEnabled({ FEATURE_REPORT_DIGEST: "true" })).toBe(true);
    expect(isReportDigestEnabled({ FEATURE_REPORT_DIGEST: " true " })).toBe(true);
  });

  it("reads the connection of the sign-in role and the site address, and nothing else", () => {
    const source = {
      DATABASE_AUTH_URL: "postgres://auth:x@db:5432/krajozbior",
      BETTER_AUTH_URL: "https://krajozbior.example.com",
      BETTER_AUTH_SECRET: "must-not-be-needed-or-returned-0123456789",
    };

    expect(parseReportDigestEnv(source)).toEqual({
      DATABASE_AUTH_URL: source.DATABASE_AUTH_URL,
      BETTER_AUTH_URL: source.BETTER_AUTH_URL,
    });
  });

  it("names the wrong variables, never their values", () => {
    const error = getError(() =>
      parseReportDigestEnv({ DATABASE_AUTH_URL: "not a url secret", BETTER_AUTH_URL: "ftp://x" }),
    );

    expect(error.message).toBe("Invalid server configuration: DATABASE_AUTH_URL, BETTER_AUTH_URL");
    expect(error.message).not.toContain("secret");
  });
});

describe("the switch of reports of a problem with a place", () => {
  it("is off unless the value is exactly true", () => {
    expect(isPlaceReportsEnabled({})).toBe(false);
    expect(isPlaceReportsEnabled({ FEATURE_PLACE_REPORTS: "" })).toBe(false);
    expect(isPlaceReportsEnabled({ FEATURE_PLACE_REPORTS: "  " })).toBe(false);
    expect(isPlaceReportsEnabled({ FEATURE_PLACE_REPORTS: "false" })).toBe(false);
    expect(isPlaceReportsEnabled({ FEATURE_PLACE_REPORTS: "true" })).toBe(true);
    expect(isPlaceReportsEnabled({ FEATURE_PLACE_REPORTS: " true " })).toBe(true);
  });

  it("counts a wrong value as off instead of failing, so a typo never collects data", () => {
    expect(isPlaceReportsEnabled({ FEATURE_PLACE_REPORTS: "TRUE" })).toBe(false);
    expect(isPlaceReportsEnabled({ FEATURE_PLACE_REPORTS: "1" })).toBe(false);
    expect(isPlaceReportsEnabled({ FEATURE_PLACE_REPORTS: "yes" })).toBe(false);
  });

  it("is read on its own: a missing value never touches the rest of the configuration", () => {
    expect(parsePlaceReportsEnv({})).toEqual({});
    expect(parsePlaceReportsEnv({ FEATURE_PLACE_REPORTS: "true" })).toEqual({
      FEATURE_PLACE_REPORTS: "true",
    });
    expect(getError(() => parsePlaceReportsEnv({ FEATURE_PLACE_REPORTS: "1" })).message).toBe(
      "Invalid server configuration: FEATURE_PLACE_REPORTS",
    );
  });

  it("reads the process environment by default", () => {
    vi.stubEnv("FEATURE_PLACE_REPORTS", "true");
    expect(isPlaceReportsEnabled()).toBe(true);
    vi.stubEnv("FEATURE_PLACE_REPORTS", "false");
    expect(isPlaceReportsEnabled()).toBe(false);
    vi.unstubAllEnvs();
  });
});

function getError(action: () => unknown): Error {
  try {
    action();
  } catch (error) {
    if (error instanceof Error) return error;
  }

  throw new Error("Expected the action to throw an Error");
}
