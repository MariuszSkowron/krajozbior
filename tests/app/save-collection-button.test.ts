import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// No DOM in unit tests: `useState` is replaced by a small store that survives
// repeated calls of the component function, so one "render" is one call.
const store = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0, refresh: vi.fn() }));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  // Also outside a React render: the ref and the effect (scrolling after a change) do nothing.
  useRef: () => ({ current: null }),
  useEffect: () => undefined,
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
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: store.refresh }) }));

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

  return {
    button: findButton(SaveCollectionButton({ collectionId: "c1", initialSaved })),
    html,
    status: region.replace(/<[^>]+>/g, ""),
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
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200 }));
});

describe("SaveCollectionButton", () => {
  it("shows the saved state with a small removal and the confirmation above (poz. 40)", () => {
    const { html, status } = render(true);

    expect(status).toBe("Kolekcja jest w „Moich kolekcjach”. Wybierz pierwsze miejsce z listy.");
    expect(html).toContain('href="#miejsca"');
    expect(html).toContain("Zapisana");
    expect(html).toContain("button--quiet");
    expect(html).not.toContain("button--primary");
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
    expect(render(true).status).toContain("Kolekcja jest w „Moich kolekcjach”.");
  });

  it("shows a failed save in the error frame, not as a success", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 429 }));

    await click();

    const { html, status } = render(true);

    expect(status).toBe("Błąd: Za dużo prób. Spróbuj za chwilę.");
    expect(html).toContain("saveError");
    expect(html).not.toContain("saveSuccess");
  });

  it("tells that the list of saved collections is full (409)", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 409 }));

    await click();
    expect(render(false).status).toBe(
      "Błąd: Masz już 200 zapisanych kolekcji — więcej się nie zmieści. Usuń którąś, żeby zapisać nową.",
    );
  });
});
