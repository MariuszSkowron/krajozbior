// Wymiary pliku JPEG z jego nagłówka (znacznik SOF), bez dekodowania obrazu i bez biblioteki
// natywnej. Służy poleceniu `photos:fetch --regen-og`, żeby poznać, czy `og.jpg` ma już nowy
// wymiar 1200×630. Zwraca `null` dla pliku, który nie jest poprawnym JPEG.

/** Znaczniki SOF0–SOF15 niosące wymiary (bez DHT 0xC4, JPG 0xC8 i DAC 0xCC). */
function isStartOfFrame(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

export function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return null;
  }

  let offset = 2;

  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) {
      return null;
    }

    const marker = bytes[offset + 1]!;

    // Bajty wypełniające 0xFF przed znacznikiem.
    if (marker === 0xff) {
      offset += 1;
      continue;
    }

    const length = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;

    if (isStartOfFrame(marker)) {
      if (length < 8 || offset + 9 > bytes.length) {
        return null;
      }

      const height = (bytes[offset + 5]! << 8) | bytes[offset + 6]!;
      const width = (bytes[offset + 7]! << 8) | bytes[offset + 8]!;

      return width > 0 && height > 0 ? { width, height } : null;
    }

    if (length < 2) {
      return null;
    }

    offset += 2 + length;
  }

  return null;
}
