"use client";

import { useLayoutEffect, useRef } from "react";

import { cleanSearchPhrase, SEARCH_MAX_LENGTH } from "@/features/catalog/domain/search";

// Pole frazy wyszukiwarki. Po przejściu odnośnikiem React zostawia w nim to, co ktoś wcześniej
// wpisał, więc nową frazę z adresu wpisujemy sami. Bez `key` na polu: po Enterze gubiłoby fokus.
export function PhraseInput({ id, phrase }: Readonly<{ id: string; phrase: string }>) {
  const input = useRef<HTMLInputElement>(null);
  const shown = useRef(phrase);

  useLayoutEffect(() => {
    const previous = shown.current;
    const field = input.current;

    shown.current = phrase;

    // Bez zmiany frazy (także przy pierwszym wyświetleniu) pole zostaje, jak jest.
    if (field === null || phrase === previous) {
      return;
    }

    // Ktoś właśnie pisze: pole ma fokus i tekst inny niż fraza z poprzedniego adresu. Spacje nie
    // liczą się jak w adresie: klawiatura telefonu potrafi dopisać jedną po podpowiedzi.
    if (
      field === document.activeElement &&
      cleanSearchPhrase(field.value) !== cleanSearchPhrase(previous)
    ) {
      return;
    }

    field.value = phrase;
  }, [phrase]);

  return (
    <input
      ref={input}
      id={id}
      name="q"
      type="search"
      defaultValue={phrase}
      maxLength={SEARCH_MAX_LENGTH}
      autoComplete="off"
      placeholder="np. wieża, Gniew, pomorskie"
    />
  );
}
