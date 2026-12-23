// The package `hyphen` has no types; only what `hyphenate.ts` uses.
declare module "hyphen/pl" {
  const hyphenator: Readonly<{
    hyphenateSync(
      text: string,
      options?: Readonly<{ minWordLength?: number; html?: boolean }>,
    ): string;
  }>;

  export default hyphenator;
}
