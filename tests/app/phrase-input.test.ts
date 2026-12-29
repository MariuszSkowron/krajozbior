import { beforeEach, describe, expect, it, vi } from "vitest";

// No DOM in unit tests: `useRef` is replaced by a store that survives repeated calls of the
// component, and the layout effect runs at once.
const store = vi.hoisted(() => ({ refs: [] as { current: unknown }[], cursor: 0 }));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useRef: (initial: unknown) => {
    const index = store.cursor++;

    store.refs[index] ??= { current: initial };

    return store.refs[index];
  },
  useLayoutEffect: (effect: () => void) => {
    effect();
  },
}));

const { PhraseInput } = await import("@/app/search/phrase-input");

const field = { value: "" };
const page = { activeElement: null as unknown };

function show(phrase: string) {
  store.cursor = 0;
  PhraseInput({ id: "search-q", phrase });
}

// The first render, then the field of the document is attached to the ref.
function open(phrase: string) {
  show(phrase);
  store.refs[0]!.current = field;
  field.value = phrase;
}

beforeEach(() => {
  store.refs = [];
  page.activeElement = null;
  vi.stubGlobal("document", page);
});

describe("PhraseInput", () => {
  it("shows the phrase of the address after a link, not the one typed before", () => {
    open("");
    field.value = "Malbrok";
    page.activeElement = field;
    show("Malbrok");
    expect(field.value).toBe("Malbrok");

    page.activeElement = null;
    show("");
    expect(field.value).toBe("");

    show("Gniew");
    expect(field.value).toBe("Gniew");
  });

  it("does not overwrite what is being typed", () => {
    open("zamek");
    page.activeElement = field;
    field.value = "zamek w Gni";
    show("wieża");

    expect(field.value).toBe("zamek w Gni");
  });

  it("follows the address when the field has the focus but nothing new in it", () => {
    open("zamek");
    page.activeElement = field;
    show("");

    expect(field.value).toBe("");
  });

  it("ignores extra spaces of the typed phrase, as the address does", () => {
    for (const typed of ["zamek ", " zamek  w Gniewie"]) {
      store.refs = [];
      open("");
      page.activeElement = field;
      field.value = typed;
      const phrase = typed.trim().replace("  ", " ");

      // Enter: the field keeps what was typed, a second word may be on its way.
      show(phrase);
      expect(field.value).toBe(typed);

      // Back: the field follows the address although it has the focus.
      show("");
      expect(field.value).toBe("");
    }
  });

  it("leaves the field alone while the phrase stays the same", () => {
    open("zamek");
    field.value = "zamek w Gni";
    show("zamek");

    expect(field.value).toBe("zamek w Gni");
  });
});
