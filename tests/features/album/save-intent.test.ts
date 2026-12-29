import { describe, expect, it } from "vitest";

import { withSaveIntent } from "@/features/album/domain/save-intent";

const params = (query: string) => new URLSearchParams(query);

describe("withSaveIntent", () => {
  it("keeps the wish to save on the path of a collection", () => {
    expect(withSaveIntent("/collections/zamki", params("zapisz=1"))).toBe(
      "/collections/zamki?zapisz=1",
    );
  });

  it("drops it for any other value, any other path and a missing parameter", () => {
    expect(withSaveIntent("/collections/zamki", params("zapisz=0"))).toBe("/collections/zamki");
    expect(withSaveIntent("/collections/zamki", params(""))).toBe("/collections/zamki");
    expect(withSaveIntent("/places/1", params("zapisz=1"))).toBe("/places/1");
    expect(withSaveIntent("/collections/a/b", params("zapisz=1"))).toBe("/collections/a/b");
    expect(withSaveIntent("//evil.example", params("zapisz=1"))).toBe("//evil.example");
  });
});
