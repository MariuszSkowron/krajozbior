// Links from a place to Google Maps (D-87): plain addresses of the public Maps URLs, without a key
// and without any script. They carry only what the page already shows about the place; where the
// explorer is never goes into them (D-14), Google Maps asks for it on its own.

import { formatPlaceAddress } from "./place-address";

type Coordinates = Readonly<{ latitude: number; longitude: number }>;

const MAPS = "https://www.google.com/maps";

function mapsUrl(action: "dir" | "search", params: Readonly<Record<string, string>>): string {
  return `${MAPS}/${action}/?${new URLSearchParams({ api: "1", ...params }).toString()}`;
}

const point = ({ latitude, longitude }: Coordinates) => `${latitude},${longitude}`;

/** The route to the coordinates of the place; the start is left for Google Maps to ask about. */
export function directionsUrl(place: Coordinates): string {
  return mapsUrl("dir", { destination: point(place) });
}

/** The same point on a map (`hasMap` in the structured data). */
export function mapPointUrl(place: Coordinates): string {
  return mapsUrl("search", { query: point(place) });
}

/** The search for the place by name and address: Google shows its reviews and opening hours there. */
export function reviewsUrl(place: Readonly<{ name: string; address: string }>): string {
  const address = formatPlaceAddress(place.address);

  return mapsUrl("search", { query: address === "" ? place.name : `${place.name}, ${address}` });
}

/** A nature reserve is recognised by its name: the catalog has no kind of a place yet. */
export function isNatureReserve(name: string): boolean {
  return /^rezerwat(?:\s|$)/i.test(name.trim());
}
