import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Strona /witaj: gość idzie na logowanie i wraca tutaj; konto bez daty idzie od razu dalej;
// cel (`dalej`) zawsze jest bezpieczną ścieżką z serwisu.
const mocks = vi.hoisted(() => ({
  getActor: vi.fn(),
  getCreatedAt: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock("@/app/request-actor", () => ({
  getRequestActor: mocks.getActor,
  getRequestAccountCreatedAt: mocks.getCreatedAt,
  loginHref: (path: string) => `/login?returnTo=${encodeURIComponent(path)}`,
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    mocks.redirect(url);
    throw new Error("NEXT_REDIRECT");
  },
}));

const { default: WelcomePage } = await import("@/app/witaj/page");

const search = (dalej: string | string[] | undefined) =>
  ({ searchParams: Promise.resolve({ dalej }) }) as const;

beforeEach(() => {
  mocks.getActor.mockReset().mockResolvedValue({ id: "1", role: "user" });
  mocks.getCreatedAt.mockReset().mockResolvedValue(new Date("2026-11-29T10:00:00Z"));
  mocks.redirect.mockReset();
});

describe("welcome page", () => {
  it("sends a guest to the login page and back to the scene, with the target kept", async () => {
    mocks.getActor.mockResolvedValue(null);

    await expect(WelcomePage(search("/kolekcje/xyz"))).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.redirect).toHaveBeenCalledWith(
      `/login?returnTo=${encodeURIComponent("/witaj?dalej=%2Fkolekcje%2Fxyz")}`,
    );
    expect(mocks.getCreatedAt).not.toHaveBeenCalled();
  });

  it("goes straight on when the creation date cannot be read", async () => {
    mocks.getCreatedAt.mockResolvedValue(null);

    await expect(WelcomePage(search("/my"))).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.redirect).toHaveBeenCalledWith("/my");
  });

  it("shows the sealed scene with a hidden heading, the date, and plain links 'Pomiń' to the target", async () => {
    const html = renderToStaticMarkup(await WelcomePage(search("/kolekcje/xyz?a=1")));

    expect(html).toMatch(/<h1[^>]*>Witaj w Krajozbiorze<\/h1>/);
    expect(html).toContain("29.11.2026");
    expect(html).toContain('<a class="');
    expect(html).toMatch(/<a [^>]*href="\/kolekcje\/xyz\?a=1"[^>]*>Pomiń<\/a>/);
    expect(html).not.toContain("egendarn");
  });

  it.each([
    "//evil.example",
    "https://evil.example",
    "/\\evil.example",
    "%2f%2fevil.example",
    "javascript:alert(1)",
    ["/my", "/x"],
    undefined,
  ])("never links outside the site for dalej=%j", async (value) => {
    const html = renderToStaticMarkup(await WelcomePage(search(value)));

    expect(html).toMatch(/<a [^>]*href="\/"[^>]*>Pomiń<\/a>/);
    expect(html).not.toContain("evil.example");
    expect(html).not.toContain("javascript:");
  });
});
