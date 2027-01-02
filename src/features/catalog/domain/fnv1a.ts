/** 32-bit FNV-1a of a text (by code points): the choices of the day spread evenly with it. */
export function fnv1a(text: string): number {
  let hash = 0x811c9dc5;

  for (const char of text) {
    hash ^= char.codePointAt(0) as number;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }

  return hash;
}
