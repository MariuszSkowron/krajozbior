import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// No DOM in unit tests: `useState` is replaced by a small store that survives
// repeated calls of the component function, so one "render" is one call.
const store = vi.hoisted(() => ({
  values: [] as unknown[],
  cursor: 0,
  refresh: vi.fn(),
  replace: vi.fn(),
  focus: vi.fn(),
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  // Also outside a React render: every ref holds a stand-in element that records the focus, and
  // an effect runs at once on each "render".
  useRef: (initial: unknown = null) => ({
    current: initial === null ? { focus: store.focus } : initial,
  }),
  useEffect: (effect: () => void) => effect(),
  useState: (initial: unknown) => {
    const index = store.cursor++;

    if (!(index in store.values)) {
      store.values[index] = initial;
    }

    return [
      store.values[index],
      (value: unknown) => {
        store.values[index] = value;
      },
    ];
  },
}));
// The hook needs a React render; in these tests the page is already hydrated.
vi.mock("@/app/use-hydrated", () => ({ useHydrated: () => true }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: store.refresh, replace: store.replace }),
}));
vi.mock("@/app/places/[placeId]/reveal-result", () => ({ revealResult: vi.fn() }));

const { SaveCollectionButton } = await import("@/app/collections/[slug]/save-collection-button");

type Node = { type?: unknown; props?: { children?: unknown; onClick?: () => void } };

// The first button in the tree (the big "Zapisuję kolekcję" or the small removal).
function findButton(node: unknown): Node | null {
  if (typeof node !== "object" || node === null) {
    return null;
  }

  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findButton(child);

      if (found !== null) {
        return found;
      }
    }

    return null;
  }

  const element = node as Node;

  return element.type === "button" ? element : findButton(element.props?.children);
}

function render(initialSaved: boolean) {
  store.cursor = 0;

  const root = SaveCollectionButton({ collectionId: "c1", initialSaved }) as ReactElement;
  const html = renderToStaticMarkup(root);
  const region = /role="status">(.*?)<\/div><div class="[^"]*saveRow/.exec(html)?.[1] ?? "";

  store.cursor = 0;

  // Znaczniki wycinamy do skutku (wzorzec akceptowany przez CodeQL; to statyczny HTML z testu).
  let status = region;
  for (let previous = ""; previous !== status;) {
    previous = status;
    status = status.replace(/<[^>]+>/g, "");
  }

  return {
    button: findButton(SaveCollectionButton({ collectionId: "c1", initialSaved })),
    html,
    status,
  };
}

async function click() {
  render(true).button?.props?.onClick?.();
  // The handler is async (fetch): let it settle.
  await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  store.values = [];
  store.cursor = 0;
  store.refresh.mockReset();
  store.replace.mockReset();
  store.focus.mockReset();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200 }));
});

describe("SaveCollectionButton", () => {
  it("shows the saved state with a small removal and no confirmation on entry", () => {
    const { html, status } = render(true);

    expect(status).toBe("");
    expect(html).toContain("Zapisana");
    expect(html).toContain("button--quiet");
    expect(html).not.toContain("button--primary");
  });

  it("confirms with a link to the places only after a click on save", async () => {
    await click();
    await click();

    const { html, status } = render(true);

    expect(status).toBe("Zapisano w „Moich kolekcjach”. Wybierz miejsce.");
    expect(html).toContain('href="#miejsca"');
    // the confirmation stands before the buttons in the DOM and is moved above them by CSS
    expect(html.indexOf("Moich kolekcjach")).toBeLessThan(html.indexOf("Usuń z zapisanych"));
  });

  it("keeps the big button before the save", () => {
    const { html, status } = render(false);

    expect(html).toContain("button--primary");
    expect(html).toContain("Zapisuję kolekcję");
    expect(html).not.toContain("Usuń z zapisanych");
    expect(status).toBe("");
  });

  it("announces the removal to screen readers after unsaving, and the save after saving", async () => {
    await click();
    expect(fetch).toHaveBeenLastCalledWith("/api/me/saved-collections/c1", { method: "DELETE" });
    expect(render(true).status).toBe("Usunięto z zapisanych.");
    expect(store.refresh).toHaveBeenCalledTimes(1);

    await click();
    expect(fetch).toHaveBeenLastCalledWith("/api/me/saved-collections/c1", { method: "PUT" });
    expect(render(true).status).toContain("Zapisano w „Moich kolekcjach”.");
  });

  it("moves the focus to the button on show after a change, not to the page body", async () => {
    render(true);
    expect(store.focus).not.toHaveBeenCalled();

    await click();
    render(false);
    expect(store.focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it("shows a failed save in the error frame, not as a success", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 429 }));

    await click();

    const { html, status } = render(true);

    expect(status).toBe("Błąd: Za dużo prób. Spróbuj za chwilę.");
    expect(html).toContain("saveError");
    expect(html).not.toContain("saveSuccess");
  });

  describe("automatic save on arrival (?zapisz=1)", () => {
    const KEY = "krajozbior:save-intent";
    const items = new Map<string, string>();

    async function arrive(): Promise<void> {
      store.cursor = 0;
      SaveCollectionButton({
        collectionId: "c1",
        initialSaved: false,
        autoSave: true,
        cleanPath: "/collections/mosty",
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    beforeEach(() => {
      items.clear();
      vi.stubGlobal("window", {
        sessionStorage: {
          getItem: (key: string) => items.get(key) ?? null,
          setItem: (key: string, value: string) => void items.set(key, value),
          removeItem: (key: string) => void items.delete(key),
        },
      });
    });

    it("saves once when the marker names this collection, deletes it and cleans the address", async () => {
      items.set(KEY, JSON.stringify({ collectionId: "c1", expiresAt: Date.now() + 60_000 }));

      await arrive();

      expect(fetch).toHaveBeenCalledTimes(1);
      expect(fetch).toHaveBeenLastCalledWith("/api/me/saved-collections/c1", { method: "PUT" });
      expect(items.has(KEY)).toBe(false);
      expect(store.replace).toHaveBeenCalledWith("/collections/mosty", { scroll: false });
      // The confirmation is announced in the status region, the focus stays where it was.
      expect(render(true).status).toContain("Zapisano w „Moich kolekcjach”.");
      expect(store.focus).not.toHaveBeenCalled();
    });

    it.each([
      ["no marker", undefined],
      ["a marker of another collection", { collectionId: "c2", expiresAt: Date.now() + 60_000 }],
      ["an expired marker", { collectionId: "c1", expiresAt: Date.now() - 1 }],
    ])("does not save with %s, and still cleans the address", async (_name, marker) => {
      if (marker !== undefined) {
        items.set(KEY, JSON.stringify(marker));
      }

      await arrive();

      expect(fetch).not.toHaveBeenCalled();
      expect(items.has(KEY)).toBe(false);
      expect(store.replace).toHaveBeenCalledWith("/collections/mosty", { scroll: false });
    });

    it("does not save when the storage is unavailable", async () => {
      vi.stubGlobal("window", {
        get sessionStorage(): Storage {
          throw new Error("blocked");
        },
      });

      await arrive();

      expect(fetch).not.toHaveBeenCalled();
      expect(store.replace).toHaveBeenCalledWith("/collections/mosty", { scroll: false });
    });

    it("does not save with a damaged marker", async () => {
      items.set(KEY, "{not json");

      await arrive();

      expect(fetch).not.toHaveBeenCalled();
    });
  });

  it("tells that the list of saved collections is full (409)", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 409 }));

    await click();
    expect(render(false).status).toBe(
      "Błąd: Masz już 200 zapisanych kolekcji. Usuń którąś, żeby zapisać nową.",
    );
  });
});
