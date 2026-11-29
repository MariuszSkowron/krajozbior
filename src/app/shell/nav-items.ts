// Pozycje głównej nawigacji zalogowanego odkrywcy (E3-S2, Q7): tylko istniejące ekrany.
// Aktualności przyszły razem ze swoim ekranem (E7-R3); Profil to ekran „Profil” (E9-1).
export type NavIconName = "home" | "cards" | "bookmark" | "profile" | "news";

export type NavItem = Readonly<{ href: string; label: string; icon: NavIconName }>;

export const navItems: readonly NavItem[] = [
  { href: "/", label: "Start", icon: "home" },
  { href: "/my/collections", label: "Moje kolekcje", icon: "cards" },
  { href: "/my/want-to-see", label: "Chcę zobaczyć", icon: "bookmark" },
  { href: "/my", label: "Profil", icon: "profile" },
  { href: "/news", label: "Aktualności", icon: "news" },
];

const within = (pathname: string, base: string) =>
  pathname === base || pathname.startsWith(`${base}/`);

/**
 * Adres pozycji, która jest bieżąca na danej trasie, albo null (np. strona logowania).
 * Strona startowa należy do „Start”. Kolekcja i miejsce należą do „Moich kolekcji” tylko wtedy,
 * gdy strona to potwierdza (`inMyCollections`: kolekcja zapisana albo miejsce otwarte z takiej
 * kolekcji); inaczej nie jest bieżąca żadna pozycja.
 */
export function activeNavHref(pathname: string, inMyCollections = false): string | null {
  if (within(pathname, "/my/collections")) {
    return "/my/collections";
  }
  if (within(pathname, "/collections") || within(pathname, "/places")) {
    return inMyCollections ? "/my/collections" : null;
  }
  if (within(pathname, "/my/want-to-see")) return "/my/want-to-see";
  if (pathname === "/my" || within(pathname, "/my/reports")) return "/my";
  if (within(pathname, "/news")) return "/news";
  if (pathname === "/") return "/";
  return null;
}

/** Odnośniki gościa w nagłówku: droga do kolekcji i do aktualności z każdej strony. */
export const guestNavItems: readonly Pick<NavItem, "href" | "label">[] = [
  { href: "/search", label: "Kolekcje" },
  { href: "/news", label: "Aktualności" },
];

/** Adres odnośnika gościa, który jest bieżący na danej trasie, albo null. */
export function activeGuestHref(pathname: string): string | null {
  if (
    within(pathname, "/search") ||
    within(pathname, "/collections") ||
    within(pathname, "/places")
  ) {
    return "/search";
  }
  if (within(pathname, "/news")) return "/news";
  return null;
}

/** Panel kuratora ma własne menu, więc menu boczne powłoki na komputerze ustępuje. */
export function isCuratorPath(pathname: string): boolean {
  return within(pathname, "/curator");
}
