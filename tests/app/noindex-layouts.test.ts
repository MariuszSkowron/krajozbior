import { describe, expect, it } from "vitest";

import nextConfig from "../../next.config";

// SEO PR-A: the private areas are out of search results, whatever page is opened under them.
describe("noindex of the private areas", () => {
  it.each([["@/app/my/layout"], ["@/app/curator/layout"]])(
    "%s asks robots not to index and not to follow",
    async (path) => {
      const { metadata } = (await import(/* @vite-ignore */ path)) as {
        metadata: { robots: unknown };
      };

      expect(metadata.robots).toEqual({ index: false, follow: false });
    },
    30_000,
  );
});

describe("next.config", () => {
  it("does not let `next dev` write the agent instruction files", () => {
    expect(nextConfig.agentRules).toBe(false);
  });
});
