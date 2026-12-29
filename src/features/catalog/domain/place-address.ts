const MUNICIPALITY_PREFIX = /^gm\.\s*/i;

const sameName = (a: string, b: string) => a.toLocaleLowerCase("pl") === b.toLocaleLowerCase("pl");

/**
 * Adres do pokazania odkrywcy: pomija człon „gm. X”, gdy gmina nazywa się tak samo jak
 * któryś wcześniejszy człon (np. „Lądek-Zdrój, gm. Lądek-Zdrój, woj. dolnośląskie” →
 * „Lądek-Zdrój, woj. dolnośląskie”). Gmina o innej nazwie zostaje. Zapis w bazie się nie zmienia.
 */
export function formatPlaceAddress(address: string): string {
  const parts = address.split(",").map((part) => part.trim());
  const kept: string[] = [];

  for (const part of parts) {
    const isMunicipality = MUNICIPALITY_PREFIX.test(part);
    const name = part.replace(MUNICIPALITY_PREFIX, "");

    if (isMunicipality && kept.some((earlier) => sameName(earlier, name))) continue;

    kept.push(part);
  }

  return kept.join(", ");
}
