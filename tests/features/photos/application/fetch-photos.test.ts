import { describe, expect, it, vi } from "vitest";

import { MediaProcessingError } from "@/features/media/domain/processing-error";
import type { ProcessedImage } from "@/features/media/infrastructure/image-processor";
import type {
  CommonsVersionInfo,
  CommonsVersionLookup,
} from "@/features/photos/domain/commons-version";
import {
  backfillOgFiles,
  fetchCommonsPhotos,
  MAX_FETCH_ATTEMPTS,
  MIN_REQUEST_INTERVAL_MS,
  requeueMissingFiles,
  type PendingPhoto,
  type PhotoFetchDeps,
  type PhotoFetchRepository,
} from "@/features/photos/application/fetch-photos";

const processed: ProcessedImage = {
  main: new Uint8Array([1, 2, 3]),
  thumb: new Uint8Array([4]),
  width: 1280,
  height: 853,
  quality: 80,
};

const photo = (overrides: Partial<PendingPhoto> = {}): PendingPhoto => ({
  id: "photo-1",
  commonsFile: "Example.jpg",
  sourceWidth: 3000,
  fetchAttempts: 0,
  retrievedAt: new Date("2026-11-20T00:00:00Z"),
  licenseCode: "cc-by-sa-4.0",
  ...overrides,
});

// Odpowiedź API o wersję pliku: ta sama, starsza niż dzień doboru, ta sama licencja i szerokość.
const currentVersion = (overrides: Partial<CommonsVersionInfo> = {}) => ({
  ok: true as const,
  info: {
    timestamp: Date.parse("2026-01-02T03:04:05Z"),
    width: 3000,
    licenseShort: "CC BY-SA 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
    fileName: "Example.jpg",
    ...overrides,
  },
});

function setup(
  rows: PendingPhoto[],
  overrides: Partial<PhotoFetchDeps> = {},
  repositoryOverrides: Partial<PhotoFetchRepository> = {},
) {
  const repository: PhotoFetchRepository = {
    listPending: vi.fn(async () => rows),
    markReady: vi.fn(async () => "ok" as const),
    recordFailure: vi.fn(async () => undefined),
    countPending: vi.fn(async () => 0),
    listReady: vi.fn(async () => []),
    requeue: vi.fn(async () => undefined),
    ...repositoryOverrides,
  };
  const storage = {
    store: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
    exists: vi.fn(async () => true),
    read: vi.fn(async () => null),
    storeOg: vi.fn(async () => undefined),
    diskSpace: vi.fn(async () => ({ freeBytes: 1, totalBytes: 1 })),
  };
  const deps: PhotoFetchDeps = {
    repository,
    download: vi.fn(async () => ({ ok: true as const, bytes: new Uint8Array([7]) })),
    lookupVersion: vi.fn(async (): Promise<CommonsVersionLookup> => currentVersion()),
    process: vi.fn(async () => processed),
    makeOg: vi.fn(async () => new Uint8Array([9])),
    storage,
    checkSpace: vi.fn(async () => ({ ok: true as const, freePercent: 50 })),
    sleep: vi.fn(async () => undefined),
    now: () => 0,
    newKey: () => "11111111-1111-4111-8111-111111111111",
    ...overrides,
  };

  return { deps, repository, storage };
}

describe("fetchCommonsPhotos", () => {
  it("downloads the thumbnail built from the file name, processes it and marks the row ready", async () => {
    const { deps, repository, storage } = setup([photo()]);
    const report = await fetchCommonsPhotos(deps, { limit: 10 });

    expect(deps.download).toHaveBeenCalledWith(
      "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/1920px-Example.jpg",
    );
    expect(storage.store).toHaveBeenCalledWith("place", "11111111-1111-4111-8111-111111111111", {
      main: processed.main,
      w400: processed.thumb,
    });
    expect(repository.markReady).toHaveBeenCalledWith(
      "photo-1",
      expect.objectContaining({
        storageKey: "11111111-1111-4111-8111-111111111111",
        width: 1280,
        height: 853,
      }),
    );
    expect(report).toEqual({ fetched: 1, failed: 0, skipped: 0, remaining: 0, reasons: {} });
    expect(repository.listPending).toHaveBeenCalledWith({ limit: 10, retryFailed: false });
  });

  it("passes the options to the list and uses the default limit", async () => {
    const { deps, repository } = setup([]);

    await fetchCommonsPhotos(deps, { retryFailed: true, organizationSlug: "gmina-a" });

    expect(repository.listPending).toHaveBeenCalledWith({
      limit: 300,
      retryFailed: true,
      organizationSlug: "gmina-a",
    });
  });

  it("counts a failed attempt and keeps the row pending until the third one", async () => {
    const download = vi.fn(async () => ({ ok: false as const, reason: "http_error" as const }));
    const { deps, repository } = setup([photo({ fetchAttempts: 1 })], { download });
    const report = await fetchCommonsPhotos(deps);

    expect(repository.recordFailure).toHaveBeenCalledWith("photo-1", 2, "pending_fetch");
    expect(report).toMatchObject({ fetched: 0, failed: 1, reasons: { http_error: 1 } });

    const last = setup([photo({ fetchAttempts: MAX_FETCH_ATTEMPTS - 1 })], { download });

    await fetchCommonsPhotos(last.deps);

    expect(last.repository.recordFailure).toHaveBeenCalledWith("photo-1", 3, "fetch_failed");
  });

  it("asks for the current version of the named file before the download", async () => {
    const { deps } = setup([photo({ commonsFile: "File:Example.jpg" })]);

    await fetchCommonsPhotos(deps);

    expect(deps.lookupVersion).toHaveBeenCalledWith("File:Example.jpg");
  });

  it.each([
    [
      "a newer version",
      currentVersion({ timestamp: Date.parse("2026-11-20T00:00:01Z") }),
      "file_changed",
    ],
    ["another source width", currentVersion({ width: 2999 }), "file_changed"],
    ["a file that is gone", { ok: false as const, reason: "file_gone" as const }, "file_gone"],
    ["a file with another name", currentVersion({ fileName: "Moved.jpg" }), "file_gone"],
    [
      "another licence",
      currentVersion({
        licenseShort: "CC BY 4.0",
        licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
      }),
      "license_changed",
    ],
  ])(
    "ends a row for good, without a download, on %s",
    async (_name, lookup: CommonsVersionLookup, reason) => {
      const { deps, repository, storage } = setup([photo()], {
        lookupVersion: vi.fn(async () => lookup),
      });
      const report = await fetchCommonsPhotos(deps);

      expect(deps.download).not.toHaveBeenCalled();
      expect(deps.process).not.toHaveBeenCalled();
      expect(storage.store).not.toHaveBeenCalled();
      expect(repository.markReady).not.toHaveBeenCalled();
      expect(repository.recordFailure).toHaveBeenCalledWith("photo-1", 1, "fetch_failed");
      expect(report).toMatchObject({ fetched: 0, failed: 1, reasons: { [reason]: 1 } });
    },
  );

  it("counts an API error as an ordinary attempt without a download", async () => {
    const { deps, repository } = setup([photo()], {
      lookupVersion: vi.fn(async () => ({ ok: false as const, reason: "api_error" as const })),
    });
    const report = await fetchCommonsPhotos(deps);

    expect(deps.download).not.toHaveBeenCalled();
    expect(repository.recordFailure).toHaveBeenCalledWith("photo-1", 1, "pending_fetch");
    expect(report.reasons).toEqual({ api_error: 1 });
  });

  it("does not ask the API for a row without a usable source width", async () => {
    const { deps } = setup([photo({ sourceWidth: null })]);

    await fetchCommonsPhotos(deps);

    expect(deps.lookupVersion).not.toHaveBeenCalled();
  });

  it("fails a row without a usable source width without a request", async () => {
    for (const sourceWidth of [null, 10]) {
      const { deps, repository } = setup([photo({ sourceWidth })]);
      const report = await fetchCommonsPhotos(deps);

      expect(deps.download).not.toHaveBeenCalled();
      expect(report.reasons).toEqual({ bad_source: 1 });
      expect(repository.recordFailure).toHaveBeenCalledWith("photo-1", 1, "pending_fetch");
    }
  });

  it("reports the code of a processing refusal (a WebP, for instance) and any other error", async () => {
    const refused = setup([photo()], {
      process: vi.fn(async () => {
        throw new MediaProcessingError("unsupported_type");
      }),
    });

    expect((await fetchCommonsPhotos(refused.deps)).reasons).toEqual({ unsupported_type: 1 });
    expect(refused.storage.store).not.toHaveBeenCalled();

    const broken = setup([photo()], {
      process: vi.fn(async () => {
        throw new Error("boom");
      }),
    });

    expect((await fetchCommonsPhotos(broken.deps)).reasons).toEqual({ processing_failed: 1 });
  });

  it("fails the attempt when the files cannot be stored", async () => {
    const { deps, repository } = setup([photo()], {
      storage: {
        store: vi.fn(async () => {
          throw new Error("disk");
        }),
        remove: vi.fn(async () => undefined),
        exists: vi.fn(),
        read: vi.fn(),
        storeOg: vi.fn(),
        diskSpace: vi.fn(),
      },
    });
    const report = await fetchCommonsPhotos(deps);

    expect(report.reasons).toEqual({ storage_failed: 1 });
    expect(repository.markReady).not.toHaveBeenCalled();
  });

  it("removes the files and ends a duplicate image for good", async () => {
    const { deps, repository, storage } = setup([photo()], undefined, {
      markReady: vi.fn(async () => "duplicate" as const),
    });
    const report = await fetchCommonsPhotos(deps);

    expect(storage.remove).toHaveBeenCalledWith("place", "11111111-1111-4111-8111-111111111111");
    expect(repository.recordFailure).toHaveBeenCalledWith("photo-1", 1, "fetch_failed");
    expect(report.reasons).toEqual({ duplicate: 1 });
  });

  it("removes the file and goes on when the row is gone", async () => {
    const { deps, storage } = setup([photo({ id: "a" }), photo({ id: "b" })], undefined, {
      markReady: vi.fn(async (id: string) => (id === "a" ? ("gone" as const) : ("ok" as const))),
    });
    const report = await fetchCommonsPhotos(deps);

    expect(storage.remove).toHaveBeenCalledTimes(1);
    expect(report).toMatchObject({ fetched: 1, failed: 1, reasons: { gone: 1 } });
  });

  it("removes the files and rethrows when the database refuses the update", async () => {
    const { deps, storage } = setup([photo()], undefined, {
      markReady: vi.fn(async () => {
        throw new Error("db");
      }),
    });

    await expect(fetchCommonsPhotos(deps)).rejects.toThrow("db");
    expect(storage.remove).toHaveBeenCalledTimes(1);
  });

  it("stops before the next file when there is no space and reports what it left", async () => {
    const checkSpace = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, freePercent: 40 })
      .mockResolvedValueOnce({ ok: false, reason: "uploads_paused", freePercent: 5 });
    const { deps } = setup([photo({ id: "a" }), photo({ id: "b" }), photo({ id: "c" })], {
      checkSpace,
    });
    const report = await fetchCommonsPhotos(deps);

    expect(report).toMatchObject({ fetched: 1, skipped: 2, stoppedBy: "uploads_paused" });
  });

  it("keeps at most one request per second", async () => {
    let clock = 10_000;
    const sleep = vi.fn(async (milliseconds: number) => {
      clock += milliseconds;
    });
    const { deps } = setup([photo({ id: "a" }), photo({ id: "b" }), photo({ id: "c" })], {
      now: () => clock,
      sleep,
    });

    await fetchCommonsPhotos(deps);

    // Przed drugim i trzecim plikiem zegar stoi, więc czekamy pełną sekundę; przed pierwszym nie.
    expect(sleep.mock.calls.map(([milliseconds]) => milliseconds)).toEqual([
      MIN_REQUEST_INTERVAL_MS,
      MIN_REQUEST_INTERVAL_MS,
    ]);
  });

  it("does not wait when enough time already passed", async () => {
    const { deps } = setup([photo({ id: "a" }), photo({ id: "b" })], {
      now: vi.fn().mockReturnValueOnce(0).mockReturnValue(5000),
    });

    await fetchCommonsPhotos(deps);

    expect(deps.sleep).not.toHaveBeenCalled();
  });

  it("returns what is still pending", async () => {
    const { deps } = setup([], undefined, { countPending: vi.fn(async () => 42) });

    expect((await fetchCommonsPhotos(deps)).remaining).toBe(42);
  });
});

describe("requeueMissingFiles", () => {
  it("sends back only the rows whose main file is gone", async () => {
    const { repository, storage } = setup([], undefined, {
      listReady: vi.fn(async () => [
        { id: "a", storageKey: "key-a" },
        { id: "b", storageKey: "key-b" },
      ]),
    });

    const exists = vi.fn(async (_kind: string, key: string) => key !== "key-b");

    expect(await requeueMissingFiles(repository, { ...storage, exists })).toBe(1);
    expect(repository.requeue).toHaveBeenCalledTimes(1);
    expect(repository.requeue).toHaveBeenCalledWith("b");
  });
});

describe("og file from the fetch (E4-3)", () => {
  it("stores the og file made by the processing together with main and w400", async () => {
    const og = new Uint8Array([8, 8]);
    const { deps, storage } = setup([photo()], {
      process: vi.fn(async () => ({ ...processed, og })),
    });

    await fetchCommonsPhotos(deps, { limit: 10 });

    expect(storage.store).toHaveBeenCalledWith("place", "11111111-1111-4111-8111-111111111111", {
      main: processed.main,
      w400: processed.thumb,
      og,
    });
  });
});

describe("backfillOgFiles", () => {
  const ready = [
    { id: "a", storageKey: "key-a" },
    { id: "b", storageKey: "key-b" },
    { id: "c", storageKey: "key-c" },
    { id: "d", storageKey: "key-d" },
  ];

  function backfillSetup(overrides: Partial<PhotoFetchDeps> = {}) {
    const { deps, storage } = setup([], undefined, { listReady: vi.fn(async () => ready) });
    // a has og, b has none, c has no main file, d is an empty og (read answers null).
    const read = vi.fn(async (_kind: string, key: string, variant: string) => {
      if (variant === "og") return key === "key-a" ? new Uint8Array([1]) : null;
      return key === "key-c" ? null : new Uint8Array([5]);
    });
    const storeOg = vi.fn(async () => undefined);
    const makeOg = vi.fn(async () => new Uint8Array([9]));

    return {
      deps: { ...deps, storage: { ...storage, read, storeOg }, makeOg, ...overrides },
      read,
      storeOg,
      makeOg,
    };
  }

  it("makes og only where it is missing, one photo at a time, and counts the failures", async () => {
    const { deps, storeOg, makeOg } = backfillSetup();

    expect(await backfillOgFiles(deps)).toEqual({ created: 2, failed: 1 });
    expect(makeOg).toHaveBeenCalledTimes(2);
    expect(storeOg).toHaveBeenCalledWith("place", "key-b", new Uint8Array([9]));
    expect(storeOg).toHaveBeenCalledWith("place", "key-d", new Uint8Array([9]));
    expect(storeOg).not.toHaveBeenCalledWith("place", "key-a", expect.anything());
  });

  it("counts a failed encode or a failed write and goes on", async () => {
    const makeOg = vi
      .fn()
      .mockRejectedValueOnce(new Error("processing_failed"))
      .mockResolvedValue(new Uint8Array([9]));
    const { deps, storeOg } = backfillSetup({ makeOg });

    expect(await backfillOgFiles(deps)).toEqual({ created: 1, failed: 2 });
    expect(storeOg).toHaveBeenCalledTimes(1);
  });

  describe("with regenerate (--regen-og)", () => {
    /** Minimal JPEG header: SOI, an APP0 segment and SOF0 with the given size. */
    function jpegOf(width: number, height: number): Uint8Array {
      return new Uint8Array([
        0xff,
        0xd8,
        0xff,
        0xe0,
        0x00,
        0x04,
        0x00,
        0x00,
        0xff,
        0xc0,
        0x00,
        0x11,
        0x08,
        height >> 8,
        height & 255,
        width >> 8,
        width & 255,
        0x03,
      ]);
    }

    function regenSetup() {
      const { deps, storage } = setup([], undefined, { listReady: vi.fn(async () => ready) });
      // a: new size, b: old 1200x748, c: not a JPEG, d: no og at all.
      const read = vi.fn(async (_kind: string, key: string, variant: string) => {
        if (variant === "main") return new Uint8Array([5]);
        if (key === "key-a") return jpegOf(1200, 630);
        if (key === "key-b") return jpegOf(1200, 748);
        if (key === "key-c") return new Uint8Array([1, 2, 3]);
        return null;
      });
      const storeOg = vi.fn(async () => undefined);
      const makeOg = vi.fn(async () => new Uint8Array([9]));

      return { deps: { ...deps, storage: { ...storage, read, storeOg }, makeOg }, storeOg };
    }

    it("replaces og files of another size or unreadable, skips the 1200x630 ones", async () => {
      const { deps, storeOg } = regenSetup();

      expect(await backfillOgFiles(deps, undefined, true)).toEqual({ created: 3, failed: 0 });
      expect(storeOg).not.toHaveBeenCalledWith("place", "key-a", expect.anything());
      expect(storeOg).toHaveBeenCalledWith("place", "key-b", new Uint8Array([9]));
    });

    it("leaves the old og untouched when it cannot be made, and without the flag skips it", async () => {
      const { deps, storeOg } = regenSetup();
      const failing = { ...deps, makeOg: vi.fn().mockRejectedValue(new Error("x")) };

      expect(await backfillOgFiles(failing, undefined, true)).toEqual({ created: 0, failed: 3 });
      expect(storeOg).not.toHaveBeenCalled();
      expect(await backfillOgFiles(deps)).toEqual({ created: 1, failed: 0 });
    });
  });

  it("stops when there is not enough free space", async () => {
    const checkSpace = vi.fn(async () => ({
      ok: false as const,
      reason: "uploads_paused" as const,
      freePercent: 1,
    }));
    const { deps, makeOg } = backfillSetup({ checkSpace } as Partial<PhotoFetchDeps>);

    expect(await backfillOgFiles(deps)).toEqual({
      created: 0,
      failed: 0,
      stoppedBy: "uploads_paused",
    });
    expect(makeOg).not.toHaveBeenCalled();
  });
});
