import { describe, expect, it } from "vitest";

import type { Region } from "@/features/catalog/domain/collection";
import {
  isOneMistake,
  parseSuggestionQuery,
  prepareSuggestionList,
  suggestPhrase,
  type SuggestionEntry,
} from "@/features/catalog/domain/search-suggestion";

const place = (name: string, address: string, region: Region): SuggestionEntry => ({
  texts: [name, address],
  regions: [region],
});
const collection = (title: string, ...regions: Region[]): SuggestionEntry => ({
  texts: [title],
  regions,
});

// A small fixed cut of the public catalog: places (name and address) and collection titles.
const CATALOG: readonly SuggestionEntry[] = [
  place(
    "Kościół św. Michała Archanioła w Sandomierzu",
    "gm. Sandomierz, woj. świętokrzyskie",
    "swietokrzyskie",
  ),
  place("Browar Kmicic", "Częstochowa, woj. śląskie", "slaskie"),
  place("Ratusz w Świdnicy", "Świdnica, gm. Świdnica, woj. dolnośląskie", "dolnoslaskie"),
  place("Zamek Królewski na Wawelu", "Kraków, woj. małopolskie", "malopolskie"),
  place("Pałac Biskupi w Krakowie", "Kraków, woj. małopolskie", "malopolskie"),
  place("Rezerwat przyrody Mierzeja Sarbska", "Łeba, gm. Wicko, woj. pomorskie", "pomorskie"),
  place(
    "Zamek w Suchej Beskidzkiej",
    "Sucha Beskidzka, gm. Sucha Beskidzka, woj. małopolskie",
    "malopolskie",
  ),
  place("Zamek w Bochotnicy", "Bochotnica, gm. Kazimierz Dolny, woj. lubelskie", "lubelskie"),
  place(
    "Rezerwat przyrody Huby Grzebieniskie",
    "gm. Kaźmierz, woj. wielkopolskie",
    "wielkopolskie",
  ),
  place("Rezerwat przyrody Kadzielnia", "Kielce, woj. świętokrzyskie", "swietokrzyskie"),
  place("Zabytkowa Kopalnia „Ignacy”", "Rybnik, woj. śląskie", "slaskie"),
  place("Pałac w Mosznej", "gm. Strzeleczki, woj. opolskie", "opolskie"),
  place(
    "Rezerwat przyrody Jezioro Orłowo Małe",
    "gm. Nidzica, woj. warmińsko-mazurskie",
    "warminsko_mazurskie",
  ),
  place("Ratusz w Lądku-Zdroju", "Lądek-Zdrój, gm. Lądek-Zdrój, woj. dolnośląskie", "dolnoslaskie"),
  place("Pałac w Maciejowcu", "Maciejowiec, gm. Lubomierz, woj. dolnośląskie", "dolnoslaskie"),
  place("Zamek Czocha", "gm. Leśna, woj. dolnośląskie", "dolnoslaskie"),
  place("Ratusz w Oleśnie", "Olesno, gm. Olesno, woj. opolskie", "opolskie"),
  place("Zamek Tenczyn", "Rudno, gm. Krzeszowice, woj. małopolskie", "malopolskie"),
  place("Muzeum Górnictwa Węglowego w Zabrzu", "Zabrze, woj. śląskie", "slaskie"),
  place("Kościół św. Wawrzyńca w Chorzowie", "Chorzów, woj. śląskie", "slaskie"),
  place("Klasztor Benedyktynów w Tyńcu", "Kraków, woj. małopolskie", "malopolskie"),
  place("Kościół św. Heleny w Nowym Sączu", "Nowy Sącz, woj. małopolskie", "malopolskie"),
  place("Kościół św. Klemensa w Zawoi", "Zawoja, gm. Zawoja, woj. małopolskie", "malopolskie"),
  place("Rezerwat przyrody Polanki", "gm. Sanok, woj. podkarpackie", "podkarpackie"),
  place("Fort W VI „Helicha”", "Grochowce, gm. Przemyśl, woj. podkarpackie", "podkarpackie"),
  place("Cerkiew św. Bazylego w Bełżcu", "Bełżec, gm. Bełżec, woj. lubelskie", "lubelskie"),
  place("Rezerwat przyrody Imielty Ług", "gm. Pysznica, woj. lubelskie", "lubelskie"),
  place(
    "Bazylika św. Jakuba Apostoła w Piotrkowie Trybunalskim",
    "Piotrków Trybunalski, woj. łódzkie",
    "lodzkie",
  ),
  place("Rezerwat przyrody Jeziorko Czerniakowskie", "Warszawa, woj. mazowieckie", "mazowieckie"),
  place(
    "Zamek książąt mazowieckich w Czersku",
    "Czersk, gm. Góra Kalwaria, woj. mazowieckie",
    "mazowieckie",
  ),
  place("Rezerwat przyrody Czaplowizna", "gm. Łochów, woj. mazowieckie", "mazowieckie"),
  place("Rezerwat przyrody Krzemienne Góry", "gm. Supraśl, woj. podlaskie", "podlaskie"),
  place("Cerkiew św. Mikołaja w Dratowie", "Dratów, gm. Ludwin, woj. lubelskie", "lubelskie"),
  collection("Bieszczady", "podkarpackie"),
  collection("Częstochowa i Ziemia Kłobucka", "slaskie"),
  collection("Jura Krakowsko-Częstochowska", "slaskie", "malopolskie"),
  collection("Kraków", "malopolskie"),
  collection("Ziemia Kłodzka", "dolnoslaskie"),
];

// The demo data has the castle in Malbork; the real catalog does not yet.
const MALBORK = place("Zamek w Malborku", "Malbork", "pomorskie");

function suggest(
  phrase: string,
  region: Region | null = null,
  entries: readonly SuggestionEntry[] = CATALOG,
) {
  const query = parseSuggestionQuery(phrase);

  return query === null ? null : suggestPhrase(prepareSuggestionList(entries), query, region);
}

describe("the suggestion for a phrase with a typo", () => {
  it.each([
    ["Sandomeirz", "Sandomierz"],
    ["Czenstochowa", "Częstochowa"],
    ["swidnca", "Świdnica"],
    ["Karkow", "Kraków"],
    ["Leab", "Łeba"],
    ["Sucha Beksidzka", "Sucha Beskidzka"],
    ["Kazmierz Dolny", "Kazimierz Dolny"],
    ["rezerwat Kadizelnia", "rezerwat Kadzielnia"],
    ["Bieszczday", "Bieszczady"],
    ["Ignayc", "Ignacy"],
    ["pomroskie", "pomorskie"],
    ["Mosznje", "Mosznej"],
    ["Niedzica", "Nidzica"],
  ])("suggests for %s: %s", (typed, expected) => {
    expect(suggest(typed)).toBe(expected);
  });

  it.each([
    "Krakw",
    "zamek w Sandomeirzu",
    "Malbrok",
    "Rabka",
    "Biskpuin",
    "Dinopark",
    // A phrase that needs no change has no suggestion.
    "Sandomierz",
  ])("has no suggestion for %s", (typed) => {
    expect(suggest(typed)).toBeNull();
  });

  it("finds Malbork once a place has it in its address, and keeps the word „w”", () => {
    const withMalbork = [...CATALOG, MALBORK];

    expect(suggest("Malbrok", null, withMalbork)).toBe("Malbork");
    expect(suggest("w Malbroku", null, withMalbork)).toBe("w Malborku");
    // The name alone says „Malborku”, so without „Malbork” in the address there is nothing.
    expect(suggest("Malbrok", null, [place("Zamek w Malborku", "", "pomorskie")])).toBeNull();
  });

  it("stays inside the chosen voivodeship, also an extra one of a collection", () => {
    expect(suggest("swidnca", "dolnoslaskie")).toBe("Świdnica");
    expect(suggest("swidnca", "pomorskie")).toBeNull();
    expect(suggest("Czenstochowska", "malopolskie")).toBe("Częstochowska");
  });

  it("has no suggestion when the phrase as typed lies in another voivodeship", () => {
    expect(suggest("Leba", "slaskie", [...CATALOG, collection("Lena", "slaskie")])).toBeNull();
  });

  it("needs every word to meet the same entry", () => {
    expect(suggest("Sandomeirz Kadzielnia")).toBeNull();
  });

  it("keeps the punctuation around a changed word only when the search still finds it", () => {
    expect(suggest("Kopalnia „Ignayc”")).toBe("Kopalnia „Ignacy”");
    expect(suggest("Sandomeirz?")).toBe("Sandomierz");
    expect(suggest("Sandomeirz, kosciol")).toBe("Sandomierz, kosciol");
    expect(suggest("Sandomeirz !!")).toBeNull();
  });

  // The catalog has „Sandomierzu” too: another form is never suggested.
  it.each(["Sandomierz?", "„Sandomierz”"])(
    "suggests the clean name for %s, correct but for the punctuation around it",
    (typed) => {
      expect(suggest(typed)).toBe("Sandomierz");
      expect(suggest(typed, "swietokrzyskie")).toBe("Sandomierz");
    },
  );

  it("suggests no other word when the clean name lies in another voivodeship", () => {
    const entries = [...CATALOG, collection("Sandomier", "slaskie")];

    expect(suggest("Sandomierz?", "slaskie", entries)).toBeNull();
  });

  it("drops the punctuation of a correct word when another word needs a change", () => {
    expect(suggest("„Sandomierz” koscoil")).toBe("Sandomierz Kościół");
  });

  it("shows the capital one of two spellings in one entry", () => {
    expect(suggest("Sarbxa", null, [collection("Sarbka sarbka", "pomorskie")])).toBe("Sarbka");
  });

  it("changes the fewest words, then takes the most frequent, then the first in the alphabet", () => {
    const entry = (title: string) => collection(title, "pomorskie");

    const oneOrTwo = [entry("Kamień Borkwo"), entry("Kamień Borkowo"), entry("Kamień Borkowo")];

    expect(suggest("Kamein Borkwo", null, oneOrTwo)).toBe("Kamień Borkwo");
    expect(suggest("Sarbxa", null, [entry("Sarbia"), entry("Sarbka"), entry("Sarbka")])).toBe(
      "Sarbka",
    );
    expect(suggest("Sarbxa", null, [entry("Sarbka"), entry("Sarbia")])).toBe("Sarbia");
  });

  it("counts spellings that differ only by capitals together and shows the capital one", () => {
    const entries = [
      collection("sarbka", "pomorskie"),
      collection("Sarbka", "pomorskie"),
      collection("sarbka", "pomorskie"),
      collection("Sarbia", "pomorskie"),
      collection("Sarbia", "pomorskie"),
    ];

    expect(suggest("Sarbxa", null, entries)).toBe("Sarbka");
  });

  it("gives no suggestion longer than 80 characters", () => {
    const long = "x".repeat(72);
    const entries = [collection(`${long} Świdnica`, "dolnoslaskie")];

    expect(suggest(`${long} swidnca`, null, entries)).toBeNull();
    expect(suggest(`${long.slice(1)} swidnca`, null, entries)).toBe(`${long.slice(1)} Świdnica`);
  });
});

describe("the words of a phrase that are compared", () => {
  it("leaves out one-letter words and keeps the separators", () => {
    expect(parseSuggestionQuery("  w   Malbroku ")).toEqual({
      parts: ["w", " ", "Malbroku"],
      positions: [2],
    });
  });

  it.each([undefined, "", "a", "a b", "a".repeat(81), "raz dwa trzy cztery pięć sześć"])(
    "has none for %s",
    (phrase) => {
      expect(parseSuggestionQuery(phrase)).toBeNull();
    },
  );
});

describe("one mistake between two words", () => {
  it.each([
    ["leab", "leba", true],
    ["krakw", "krakow", false],
    ["abc", "acb", false],
    ["borkowo", "borkowo", false],
    ["borkowo", "korkowo", false],
    ["borkowo", "borowo", true],
    ["borowo", "borkowo", true],
    ["borkowo", "borkowa", true],
    ["borkow", "borkowo", true],
    ["borkowo", "borkow", true],
    ["borkowo", "borko", false],
    ["borkowo", "bokrowa", false],
    ["lena", "leba", false],
    ["lebaa", "leba", false],
  ])("%s and %s: %s", (typed, known, expected) => {
    expect(isOneMistake(typed, known)).toBe(expected);
  });
});
