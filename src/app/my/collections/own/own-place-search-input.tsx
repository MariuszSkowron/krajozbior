"use client";

import { useRouter } from "next/navigation";

/**
 * True when the field has just become empty while the page still shows the results of an earlier
 * phrase: the native cross of a search field, Esc and deleting the text all end this way.
 */
export function shouldDropResults(value: string, appliedPhrase: string): boolean {
  return value === "" && appliedPhrase !== "";
}

/**
 * The search field of "Dodaj miejsce z katalogu". The form is a plain GET, so the results live
 * in the address (`?q=`); when the field is emptied the address is cleaned too, and the list and
 * the counter disappear with it.
 */
export function OwnPlaceSearchInput({
  collectionId,
  appliedPhrase,
  maxLength,
}: Readonly<{ collectionId: string; appliedPhrase: string; maxLength: number }>) {
  const router = useRouter();

  return (
    <input
      id="q"
      name="q"
      type="search"
      maxLength={maxLength}
      defaultValue={appliedPhrase}
      autoComplete="off"
      onChange={(event) => {
        if (shouldDropResults(event.currentTarget.value, appliedPhrase)) {
          router.replace(`/my/collections/own/${collectionId}`, { scroll: false });
        }
      }}
    />
  );
}
