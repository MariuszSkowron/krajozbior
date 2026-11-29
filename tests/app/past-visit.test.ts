import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// No DOM in unit tests: `useState` and `useRef` are replaced by a small store that survives
// repeated calls of the component function; effects are not run.
const store = vi.hoisted(() => ({
  values: [] as unknown[],
  cursor: 0,
  refs: [] as { current: unknown }[],
  refCursor: 0,
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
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
  useRef: (initial: unknown) => {
    const index = store.refCursor++;

    store.refs[index] ??= { current: initial };

    return store.refs[index];
  },
  useEffect: () => undefined,
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));
vi.mock("@/app/use-hydrated", () => ({ useHydrated: () => true }));

const { PastVisit } = await import("@/app/places/[placeId]/past-visit");

type Node = { type?: unknown; props?: { children?: unknown; onClick?: () => void } };

// The first button whose text is `label`.
function findButton(node: unknown, label: string): Node | null {
  if (typeof node !== "object" || node === null) {
    return null;
  }

  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findButton(child, label);

      if (found !== null) {
        return found;
      }
    }

    return null;
  }

  const element = node as Node;

  if (element.type === "button" && element.props?.children === label) {
    return element;
  }

  return findButton(element.props?.children, label);
}

beforeEach(() => {
  store.values = [];
  store.cursor = 0;
  store.refs = [];
  store.refCursor = 0;
});

describe("PastVisit", () => {
  it("returns the focus to the opening button when the form is cancelled", () => {
    // The state `open` is the first, the refs are: status, alert, form, opening button.
    store.values = [true];

    const focus = vi.fn();

    store.refs[3] = { current: { focus } };

    const root = PastVisit({ placeId: "p1", existing: null }) as ReactElement;
    const cancel = findButton(root, "Anuluj");

    expect(cancel).not.toBeNull();
    expect(focus).not.toHaveBeenCalled();

    cancel?.props?.onClick?.();

    expect(store.values[0]).toBe(false);
    expect(focus).toHaveBeenCalledTimes(1);
  });
});
