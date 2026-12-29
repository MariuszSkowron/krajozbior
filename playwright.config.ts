import { defineConfig, devices } from "@playwright/test";

// Port 3000 is the default; locally it is often taken by a dev server, which
// reuseExistingServer would silently test instead. Use E2E_PORT=3100 there.
// The port goes into the server's shell command, so only digits are accepted.
const port = process.env.E2E_PORT ?? "3000";
if (!/^\d{1,5}$/.test(port)) {
  throw new Error("E2E_PORT must be a port number");
}
const baseURL = `http://127.0.0.1:${port}`;

// A second copy of the application with announcing events switched on (EVENTS_ANNOUNCE_ENABLED,
// spec E6, D-E6-8): the switch is read from the environment of the server, so the two states of
// e2e/curator-events.spec.ts need two servers. The same database and build; its own port
// (E2E_PORT + 400 unless E2E_EVENTS_PORT is set, which scripts/test-env/ does with a free port of
// the station; the specs compute the same address). Playwright never reuses a server on it.
// The main server has the switch off, on purpose: e2e/events-notice.spec.ts checks both states.
const eventsPort = process.env.E2E_EVENTS_PORT ?? String(Number(port) + 400);
if (!/^\d{1,5}$/.test(eventsPort) || Number(eventsPort) > 65535) {
  throw new Error("E2E_EVENTS_PORT must be a port number");
}
const eventsEnabledBaseURL = `http://127.0.0.1:${eventsPort}`;

// Set by `npm run test:e2e:webkit`: the application is then reached through e2e/https-proxy.mjs,
// because WebKit refuses `Secure` cookies over http, also from a loopback address.
const httpsPort = process.env.E2E_HTTPS_PORT;
if (httpsPort !== undefined && !/^\d{1,5}$/.test(httpsPort)) {
  throw new Error("E2E_HTTPS_PORT must be a port number");
}
const httpsURL = httpsPort === undefined ? undefined : `https://127.0.0.1:${httpsPort}`;

function appServer(
  serverPort: string,
  url: string,
  extraEnv: Record<string, string> = {},
  reuseExistingServer = !process.env.CI,
) {
  return {
    command: `npm run start -- --hostname 127.0.0.1 --port ${serverPort}`,
    url,
    reuseExistingServer,
    timeout: 120_000,
    env: {
      NODE_ENV: "production",
      PORT: serverPort,
      HOSTNAME: "127.0.0.1",
      // Test-only fallbacks: a throwaway session secret, not a credential. The
      // login specs also need a migrated, seeded database reached as krajozbior_app
      // and krajozbior_auth (see e2e/login.spec.ts); without one they are skipped.
      DATABASE_URL:
        process.env.DATABASE_URL ?? "postgres://krajozbior:krajozbior@127.0.0.1:5432/krajozbior",
      DATABASE_AUTH_URL:
        process.env.DATABASE_AUTH_URL ??
        "postgres://krajozbior:krajozbior@127.0.0.1:5432/krajozbior",
      BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET ?? "e2e-only-secret-0123456789abcdef-xyz",
      // A production build requires the public address; plain http is accepted
      // only for this loopback host.
      BETTER_AUTH_URL: url,
      // Sign-in codes go to a local outbox; a production build accepts it only
      // with the test flag and a loopback BETTER_AUTH_URL.
      EMAIL_TRANSPORT: "outbox",
      EMAIL_OUTBOX_DIR: ".data/e2e-email-outbox",
      EMAIL_OUTBOX_TEST_ONLY: "1",
      // A production build has no default sender address (parseEmailEnv).
      EMAIL_FROM: "noreply@krajozbior.local",
      // Photo files of the E2E specs: e2e/commons-photos.spec.ts writes them here (E4-2b).
      MEDIA_ROOT: ".data/e2e-media",
      // The seeded demo accounts sign in to a production build only with this
      // test flag and a loopback BETTER_AUTH_URL (isDemoSignInAllowed).
      DEMO_ACCOUNTS_TEST_ONLY: "1",
      // Reports of a problem with a place (P4b) are off by default; the specs need them on.
      FEATURE_PLACE_REPORTS: "true",
      // No memory of "Miejsce dnia": specs delete the places they seed.
      PLACE_OF_DAY_CACHE_TTL_MS: "0",
      ...extraEnv,
    },
  };
}

export default defineConfig({
  testDir: "./e2e",
  // The seeded demo accounts accept the terms before the run (F-K3).
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  outputDir: "test-results",
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
    ...(httpsURL === undefined
      ? []
      : [
          {
            // The main paths of an explorer in the engine of Safari, with the profile of a phone:
            // every browser on an iPhone uses that engine. It is not Safari itself, so it does not
            // replace a try on a real phone. Run it with `npm run test:e2e:webkit`
            // (docs/testing.md); without the proxy the project does not exist.
            name: "webkit-phone",
            use: {
              ...devices["iPhone 15"],
              baseURL: httpsURL,
              // The certificate of the proxy is self-signed.
              ignoreHTTPSErrors: true,
            },
            // Screens that exist only on a computer (the panel of a curator, sign-out in the header).
            grepInvert: /@desktop/,
            testMatch: [
              "golden-path.spec.ts",
              "first-contact.spec.ts",
              "login.spec.ts",
              "public-catalog.spec.ts",
              "on-site-visit.spec.ts",
              "save-after-signup.spec.ts",
              "leave-during-refresh.spec.ts",
            ],
          },
        ]),
  ],
  webServer: [
    ...(httpsURL === undefined
      ? [appServer(port, baseURL)]
      : [
          // Never reused: a server started for Chromium has the http address in its settings.
          appServer(port, baseURL, { BETTER_AUTH_URL: httpsURL }, false),
          {
            command: `node e2e/https-proxy.mjs ${httpsPort} ${port}`,
            url: httpsURL,
            ignoreHTTPSErrors: true,
            reuseExistingServer: false,
          },
        ]),
    // Never reused: a foreign server on this port would have the switch off (or be somebody
    // else's application), and the spec would test the wrong state.
    appServer(eventsPort, eventsEnabledBaseURL, { EVENTS_ANNOUNCE_ENABLED: "true" }, false),
  ],
});
