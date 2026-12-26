"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";

import {
  ACCESS_RESTRICTION_LABELS,
  EVENT_EXCLUSION_LABELS,
} from "@/features/catalog/domain/place-access-notice";
import {
  closedUntil,
  type StoredUnavailability,
  type UnavailableReason,
} from "@/features/catalog/domain/place-availability";
import type { DescriptionReference } from "@/features/catalog/domain/description-reference";
import {
  ACCESS_RESTRICTIONS,
  EVENT_EXCLUSIONS,
  type AccessRestriction,
  type EventExclusion,
  PLACE_ACCESS_MAX_LENGTH,
  PLACE_ADDRESS_MAX_LENGTH,
  PLACE_DESCRIPTION_MAX_LENGTH,
  PLACE_NAME_MAX_LENGTH,
  VISIT_RADIUS_DEFAULT_M,
  VISIT_RADIUS_MAX_M,
  VISIT_RADIUS_MIN_M,
} from "@/features/catalog/domain/place";

import { searchAddress } from "./address-search";
import { callApi } from "./curator-api";
import { failed, Field, FeedbackRegion, type Feedback } from "./curator-ui";
import { DescriptionReferencesField } from "./description-references-field";
import styles from "./curator.module.css";
import { fieldHint, parseNumberField, withHints } from "./failure-message";
import {
  describePin,
  formatCoordinate,
  readPosition,
  typedPinNote,
  readRadius,
  type PinPosition,
} from "./place-coordinates";
import { PlaceMapLoader } from "./place-map-loader";
import {
  CLEAR_STATE_BODY,
  draftBody,
  initialDraft,
  type UnavailabilityDraft,
} from "./place-unavailability-draft";
import { PlaceUnavailabilityFields } from "./place-unavailability-fields";
import { useUnsavedChanges } from "./unsaved-changes";
import { GEOCODE_QUERY_MAX_LENGTH, type GeocodeResult } from "@/features/catalog/domain/geocode";

type SearchState =
  | Readonly<{ kind: "idle" }>
  | Readonly<{ kind: "busy" }>
  | Readonly<{ kind: "results"; results: readonly GeocodeResult[] }>
  | Readonly<{ kind: "empty" }>
  | Readonly<{ kind: "chosen"; label: string; addressFilled: boolean }>
  | Readonly<{ kind: "failed"; message: string }>;

const SEARCH_FIELD_ID = "place-address-search";
const COORDINATES_SUMMARY = "Współrzędne i promień potwierdzania wizyty";

type PlaceValues = Readonly<{
  name: string;
  description: string;
  address: string;
  accessInfo: string;
  accessRestriction: AccessRestriction;
  eventExclusion: EventExclusion;
  latitude: number;
  longitude: number;
  visitRadiusM: number;
}>;

type PlaceFormProps = Readonly<
  | { mode: "create"; collectionId: string; collectionPoints: readonly PinPosition[] }
  | {
      mode: "edit";
      collectionId: string;
      /** Today in Poland (from the server): the limits of the date of the closure. */
      today: string;
      place: PlaceValues & {
        id: string;
        version: number;
        unavailableUntil: string | null;
        unavailableReason: UnavailableReason | null;
        unavailableMessage: string | null;
        unavailableSetOn: string | null;
        descriptionReferences: readonly DescriptionReference[];
      };
    }
>;

const FIELDS = {
  name: ["place-name", "Nazwa"],
  description: ["place-description", "Opis"],
  removedDescriptionReferences: ["place-references", "Źródła opisu"],
  address: ["place-address", "Adres"],
  accessInfo: ["place-access", "Dostęp"],
  accessRestriction: ["place-access-restriction", "Wejście na teren"],
  eventExclusion: ["place-event-exclusion", "Udział w wydarzeniach z kartą specjalną"],
  unavailableUntil: ["place-unavailable-until", "Do kiedy (włącznie)"],
  unavailableReason: ["place-unavailable-reason", "Powód"],
  unavailableMessage: ["place-unavailable-message", "Komunikat dla odkrywców"],
  latitude: ["place-latitude", "Szerokość geograficzna"],
  longitude: ["place-longitude", "Długość geograficzna"],
  visitRadiusM: ["place-radius", "Promień potwierdzania wizyty"],
} as const;

// Fields of a place; the position is set with a pin on the map (K-39) or typed in the folded
// "Współrzędne i promień potwierdzania wizyty"; an address search sets the pin too (K-2). Same shape as the collection form: the outer part keeps the
// message, the fields are keyed by the stored version.
export function PlaceForm(props: PlaceFormProps) {
  const router = useRouter();
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const key = props.mode === "edit" ? props.place.version : "new";

  return (
    <div>
      <FeedbackRegion
        feedback={feedback}
        fields={FIELDS}
        onReload={() => {
          setFeedback({ kind: "info", message: "Wczytano aktualną wersję miejsca." });
          router.refresh();
        }}
      />
      <PlaceFields key={key} {...props} feedback={feedback} onFeedback={setFeedback} />
    </div>
  );
}

function PlaceFields({
  feedback,
  onFeedback,
  ...props
}: PlaceFormProps & Readonly<{ feedback: Feedback | null; onFeedback: (f: Feedback) => void }>) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const refused = feedback?.kind === "error" ? feedback.fields : [];
  // What was sent last: the sentence about hidden characters only when they are the cause.
  const [sent, setSent] = useState<Readonly<Record<string, string>> | null>(null);
  const hint = (name: keyof typeof FIELDS) =>
    refused.includes(name) ? fieldHint(name, sent) : undefined;
  const stored = props.mode === "edit" ? props.place : null;
  const today = props.mode === "edit" ? props.today : null;
  const storedState: StoredUnavailability = {
    until: stored?.unavailableUntil ?? null,
    reason: stored?.unavailableReason ?? null,
    message: stored?.unavailableMessage ?? null,
  };
  // Whether the closure lasted when the form was opened (decides what a switched-off state means).
  const wasActive = today !== null && closedUntil(storedState.until, today) !== null;
  const [draft, setDraft] = useState<UnavailabilityDraft>(() =>
    initialDraft(storedState, today ?? ""),
  );
  const [latitudeText, setLatitudeText] = useState(
    stored === null ? "" : formatCoordinate(stored.latitude),
  );
  const [longitudeText, setLongitudeText] = useState(
    stored === null ? "" : formatCoordinate(stored.longitude),
  );
  const [radiusText, setRadiusText] = useState(
    String(stored?.visitRadiusM ?? VISIT_RADIUS_DEFAULT_M),
  );
  // The pin follows the fields only for a value in range (readPosition), set on leaving a field.
  const [position, setPosition] = useState<PinPosition | null>(
    stored === null ? null : { latitude: stored.latitude, longitude: stored.longitude },
  );
  const [mapShown, setMapShown] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [openedFor, setOpenedFor] = useState<Feedback | null>(null);
  const [tilesFailed, setTilesFailed] = useState(false);
  const [positionMissing, setPositionMissing] = useState(false);
  const [typedNote, setTypedNote] = useState<string | null>(null);
  const [addressText, setAddressText] = useState(stored?.address ?? "");
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState<SearchState>({ kind: "idle" });
  const [focusToken, setFocusToken] = useState(0);
  const [removedReferences, setRemovedReferences] = useState<ReadonlySet<number>>(new Set());
  // What "Opis" holds, only for the sentences above the sources (the field itself is uncontrolled).
  const [descriptionText, setDescriptionText] = useState(stored?.description ?? "");
  const descriptionChanged =
    descriptionText.replace(/\r\n?/g, "\n").trim() !== (stored?.description ?? "");
  const { setDirty } = useUnsavedChanges();
  const references = stored?.descriptionReferences ?? [];
  const showMapButton = useRef<HTMLButtonElement>(null);
  const missingNotice = useRef<HTMLParagraphElement>(null);
  const mapHolder = useRef<HTMLDivElement>(null);
  const focusShowButton = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const clearRequested = useRef(false);
  const coordinatesRefused = ["latitude", "longitude", "visitRadiusM"].some((name) =>
    refused.includes(name),
  );

  // A refused coordinate sits in the folded part: open it before the summary moves the focus.
  if (coordinatesRefused && openedFor !== feedback) {
    setOpenedFor(feedback);
    setSettingsOpen(true);
  }

  useEffect(() => {
    if (!mapShown && focusShowButton.current) {
      focusShowButton.current = false;
      showMapButton.current?.focus();
    }

    // The button is gone once the map is asked for: keep the focus on the loading text until the
    // map mounts and takes it (if the fragment never loads, the focus stays here, not on body).
    if (mapShown) {
      mapHolder.current?.focus();
    }
  }, [mapShown]);

  // A refused closure field takes the focus (the summary above names it too): the first refused
  // field in the order of the form, when it belongs to the closure part.
  useEffect(() => {
    const fields = feedback?.kind === "error" ? feedback.fields : [];
    const first = (Object.keys(FIELDS) as (keyof typeof FIELDS)[]).find((name) =>
      fields.includes(name),
    );

    if (first?.startsWith("unavailable")) {
      document.getElementById(FIELDS[first][0])?.focus();
    }
  }, [feedback]);

  // The fields are remounted on a new version: nothing typed is left, so nothing is unsaved.
  useEffect(() => () => setDirty(false), [setDirty]);

  async function runSearch() {
    if (search.kind === "busy") {
      return;
    }

    setSearch({ kind: "busy" });

    const found = await searchAddress(searchText);

    if (!found.ok) {
      setSearch({ kind: "failed", message: found.message });
    } else if (found.results.length === 0) {
      setSearch({ kind: "empty" });
    } else {
      setSearch({ kind: "results", results: found.results });
    }
  }

  function choose(result: GeocodeResult) {
    pick({ latitude: result.latitude, longitude: result.longitude });
    // An empty "Adres" takes the chosen label (the curator can edit it); a filled one is never
    // overwritten, the status line says so.
    const fillAddress =
      addressText.trim() === "" && result.label.length <= PLACE_ADDRESS_MAX_LENGTH;

    if (fillAddress) {
      setAddressText(result.label);
    }

    setSearch({ kind: "chosen", label: result.label, addressFilled: fillAddress });
    setMapShown(true);
    setFocusToken((token) => token + 1);
  }

  function pick(next: PinPosition) {
    setDirty(true);
    setPosition(next);
    setLatitudeText(formatCoordinate(next.latitude));
    setLongitudeText(formatCoordinate(next.longitude));
    setPositionMissing(false);
    setTypedNote(null);
  }

  function commitTyped(latitude: string, longitude: string) {
    const typed = readPosition(latitude, longitude);

    setTypedNote(typedPinNote(latitude, longitude));

    if (typed !== null) {
      setPosition(typed);
    } else if (latitude.trim() === "" && longitude.trim() === "") {
      // Both fields cleared: the status line says "not set" instead of keeping the old pin.
      setPosition(null);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const clearing = clearRequested.current;

    clearRequested.current = false;

    if (pending) {
      return;
    }

    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? "");

    // No pin and no typed coordinates: say it here (the server refuses it as well).
    if (text("latitude").trim() === "" || text("longitude").trim() === "") {
      setPositionMissing(true);
      // The place to fix it is shown, not folded away: the fields and the map (UX-04).
      setSettingsOpen(true);
      setMapShown(true);
      requestAnimationFrame(() => missingNotice.current?.focus());

      return;
    }

    setPositionMissing(false);
    const values = {
      name: text("name"),
      description: text("description"),
      address: text("address"),
      accessInfo: text("accessInfo"),
      accessRestriction: text("accessRestriction"),
      eventExclusion: text("eventExclusion"),
      latitude: parseNumberField(text("latitude")),
      longitude: parseNumberField(text("longitude")),
      visitRadiusM: parseNumberField(text("visitRadiusM")),
    };

    setPending(true);
    const sentValues = {
      name: values.name,
      description: values.description,
      address: values.address,
      accessInfo: values.accessInfo,
      unavailableMessage: draft.message,
    };

    setSent(sentValues);

    if (props.mode === "create") {
      const result = await callApi<{ placeId?: string } | null>(
        "POST",
        `/api/curator/collections/${props.collectionId}/places`,
        "place",
        values,
      );

      if (result.ok) {
        const placeId = String(result.value?.placeId ?? "");

        setDirty(false);

        router.push(
          `/curator/collections/${props.collectionId}${
            placeId === "" ? "" : `?added=${encodeURIComponent(placeId)}`
          }`,
        );

        return;
      }

      onFeedback(failed(withHints(result.failure, sentValues)));
      setPending(false);

      return;
    }

    const result = await callApi("PATCH", `/api/curator/places/${props.place.id}`, "place", {
      version: props.place.version,
      ...values,
      ...(clearing ? CLEAR_STATE_BODY : draftBody(draft, wasActive)),
      // Only the positions to remove, counted in the list of this version (never the list itself).
      ...(removedReferences.size === 0
        ? {}
        : { removedDescriptionReferences: [...removedReferences].sort((a, b) => a - b) }),
    });

    if (result.ok) {
      // The collection shows "Zapisano zmiany miejsca" at the row (K-40).
      setDirty(false);
      router.push(`/curator/collections/${props.collectionId}?saved=${props.place.id}`);
    } else {
      setPending(false);
      onFeedback(failed(withHints(result.failure, sentValues)));
    }
  }

  // A click on a button raises no change of the form, so the unsaved state is set here.
  function toggleReference(position: number) {
    setDirty(true);
    setRemovedReferences((current) => {
      const next = new Set(current);

      if (!next.delete(position)) {
        next.add(position);
      }

      return next;
    });
  }

  // "Miejsce znów otwarte" saves the whole form (nothing typed is lost) with the closure taken
  // away, the same way and with the same checks as "Zapisz zmiany".
  function clearState() {
    if (pending || props.mode !== "edit") {
      return;
    }

    clearRequested.current = true;
    formRef.current?.requestSubmit();
  }

  return (
    <form
      ref={formRef}
      className={styles.form}
      onSubmit={submit}
      onChange={(event) => {
        // The search field has no name and is not part of the place.
        if ((event.target as HTMLElement).id !== SEARCH_FIELD_ID) {
          setDirty(true);
        }
      }}
      noValidate
    >
      <Field
        id={FIELDS.name[0]}
        label="Nazwa"
        help={`Do ${PLACE_NAME_MAX_LENGTH} znaków.`}
        invalidHint={hint("name")}
      >
        {(aria) => (
          <input
            {...aria}
            name="name"
            type="text"
            defaultValue={stored?.name ?? ""}
            required
            autoComplete="off"
          />
        )}
      </Field>
      <Field
        id={FIELDS.description[0]}
        label="Opis"
        help={`Do ${PLACE_DESCRIPTION_MAX_LENGTH} znaków. Pusty wiersz zaczyna nowy akapit. Odkrywca najpierw widzi pierwszy, a resztę po dotknięciu „Czytaj dalej”.`}
        invalidHint={hint("description")}
      >
        {(aria) => (
          <textarea
            {...aria}
            name="description"
            rows={5}
            defaultValue={stored?.description ?? ""}
            onChange={(event) => setDescriptionText(event.target.value)}
          />
        )}
      </Field>
      {references.length === 0 ? null : (
        <DescriptionReferencesField
          id={FIELDS.removedDescriptionReferences[0]}
          references={references}
          removed={removedReferences}
          onToggle={toggleReference}
          descriptionChanged={descriptionChanged}
          descriptionEmpty={descriptionText.trim() === ""}
        />
      )}
      <div className={styles.row}>
        <Field
          id={FIELDS.address[0]}
          label="Adres"
          help={`Do ${PLACE_ADDRESS_MAX_LENGTH} znaków.`}
          invalidHint={hint("address")}
        >
          {(aria) => (
            <input
              {...aria}
              name="address"
              type="text"
              value={addressText}
              onChange={(event) => setAddressText(event.target.value)}
              autoComplete="off"
            />
          )}
        </Field>
        <Field
          id={FIELDS.accessInfo[0]}
          label="Dostęp"
          help={`Na przykład godziny zwiedzania; do ${PLACE_ACCESS_MAX_LENGTH} znaków.`}
          invalidHint={hint("accessInfo")}
        >
          {(aria) => (
            <input
              {...aria}
              name="accessInfo"
              type="text"
              defaultValue={stored?.accessInfo ?? ""}
              autoComplete="off"
            />
          )}
        </Field>
      </div>
      <Field
        id={FIELDS.accessRestriction[0]}
        label="Wejście na teren"
        help="Odkrywca zobaczy ostrzeżenie przed wejściem na teren. Punkt potwierdzenia wizyty ustaw wtedy np. przy drodze."
        invalidHint={hint("accessRestriction")}
      >
        {(aria) => (
          <select
            {...aria}
            name="accessRestriction"
            defaultValue={stored?.accessRestriction ?? "none"}
          >
            {ACCESS_RESTRICTIONS.map((value) => (
              <option key={value} value={value}>
                {ACCESS_RESTRICTION_LABELS[value]}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field
        id={FIELDS.eventExclusion[0]}
        label={FIELDS.eventExclusion[1]}
        help="Miejsca kultu, miejsca pamięci i tereny wojskowe nie biorą udziału w wydarzeniach z kartą specjalną i nie dają karty."
        invalidHint={hint("eventExclusion")}
      >
        {(aria) => (
          <select {...aria} name="eventExclusion" defaultValue={stored?.eventExclusion ?? "none"}>
            {EVENT_EXCLUSIONS.map((value) => (
              <option key={value} value={value}>
                {EVENT_EXCLUSION_LABELS[value]}
              </option>
            ))}
          </select>
        )}
      </Field>
      {today === null ? null : (
        <PlaceUnavailabilityFields
          draft={draft}
          onChange={(next) => setDraft((current) => ({ ...current, ...next }))}
          stored={storedState}
          setOn={stored?.unavailableSetOn ?? null}
          today={today}
          refused={refused}
          sent={sent}
          active={wasActive}
          busy={pending}
          onClear={() => void clearState()}
        />
      )}
      <fieldset className={styles.fieldset}>
        <legend>Położenie miejsca</legend>
        <div className={styles.addressSearch}>
          <Field id={SEARCH_FIELD_ID} label="Znajdź miejsce po adresie">
            {(aria) => (
              <input
                {...aria}
                type="text"
                value={searchText}
                maxLength={GEOCODE_QUERY_MAX_LENGTH}
                onChange={(event) => setSearchText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void runSearch();
                  }
                }}
                autoComplete="off"
              />
            )}
          </Field>
          <button
            type="button"
            className={`button button--outline ${styles.pending}`}
            aria-disabled={search.kind === "busy"}
            onClick={() => void runSearch()}
          >
            {search.kind === "busy" ? "Szukam…" : "Szukaj"}
          </button>
        </div>
        <div role="status" className={styles.searchOutcome} data-testid="address-search-status">
          {search.kind === "empty"
            ? "Nic nie znaleziono. Sprawdź pisownię, dopisz miejscowość albo ustaw pinezkę na mapie."
            : null}
          {search.kind === "failed" ? search.message : null}
          {search.kind === "chosen"
            ? `Pinezka: ${search.label}. ${
                search.addressFilled
                  ? "Adres trafił do pola „Adres”. "
                  : "Pole „Adres” zostało bez zmian. "
              }Sprawdź położenie na mapie.`
            : null}
          {search.kind === "results" ? `Wyniki: ${search.results.length}. Wybierz właściwy.` : null}
        </div>
        {search.kind === "results" ? (
          <ul className={styles.searchResults} aria-label="Wyniki wyszukiwania adresu">
            {search.results.map((result) => (
              <li key={`${result.latitude},${result.longitude},${result.label}`}>
                <button
                  type="button"
                  className="button button--outline"
                  onClick={() => choose(result)}
                >
                  {result.label}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {search.kind === "results" ? (
          <p className={styles.searchCredit}>
            Wyniki wyszukiwania:{" "}
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">
              © OpenStreetMap contributors
            </a>
          </p>
        ) : null}
        <p className={styles.pinStatus} aria-live="polite" data-testid="pin-status">
          {describePin(position)}
        </p>
        <p className={styles.pinNote} aria-live="polite" data-testid="pin-note">
          {typedNote}
        </p>
        {positionMissing ? (
          <p ref={missingNotice} tabIndex={-1} className={styles.fieldError}>
            <span className={styles.errorPrefix}>Błąd: </span>
            Znajdź miejsce po adresie, ustaw pinezkę na mapie albo wpisz współrzędne poniżej.
          </p>
        ) : null}
        {mapShown ? (
          <div ref={mapHolder} tabIndex={-1}>
            <PlaceMapLoader
              position={position}
              radiusM={readRadius(radiusText)}
              bounds={props.mode === "create" ? props.collectionPoints : []}
              focusToken={focusToken}
              onPick={pick}
              onTilesFailed={() => {
                setTilesFailed(true);
                setSettingsOpen(true);
              }}
              onHide={() => {
                focusShowButton.current = true;
                setMapShown(false);
              }}
            />
          </div>
        ) : (
          <div className={styles.actions}>
            <button
              ref={showMapButton}
              type="button"
              className="button button--outline"
              onClick={() => {
                setTilesFailed(false);
                setMapShown(true);
              }}
            >
              Pokaż mapę
            </button>
          </div>
        )}
        {tilesFailed ? (
          <p role="status" className={styles.help}>
            Nie udało się wczytać mapy. Wpisz współrzędne w części „{COORDINATES_SUMMARY}”.
          </p>
        ) : null}
        <details
          className={styles.settings}
          open={settingsOpen}
          onToggle={(event) => setSettingsOpen(event.currentTarget.open)}
        >
          <summary>{COORDINATES_SUMMARY}</summary>
          <div className={styles.row3}>
            <Field
              id={FIELDS.latitude[0]}
              label="Szerokość geograficzna"
              help="Od −90 do 90, na przykład 54,0928."
              invalidHint={hint("latitude")}
            >
              {(aria) => (
                <input
                  {...aria}
                  name="latitude"
                  type="text"
                  inputMode="decimal"
                  value={latitudeText}
                  onChange={(event) => setLatitudeText(event.target.value)}
                  onBlur={() => commitTyped(latitudeText, longitudeText)}
                  required
                  autoComplete="off"
                />
              )}
            </Field>
            <Field
              id={FIELDS.longitude[0]}
              label="Długość geograficzna"
              help="Od −180 do 180, na przykład 18,7919."
              invalidHint={hint("longitude")}
            >
              {(aria) => (
                <input
                  {...aria}
                  name="longitude"
                  type="text"
                  inputMode="decimal"
                  value={longitudeText}
                  onChange={(event) => setLongitudeText(event.target.value)}
                  onBlur={() => commitTyped(latitudeText, longitudeText)}
                  required
                  autoComplete="off"
                />
              )}
            </Field>
            <Field
              id={FIELDS.visitRadiusM[0]}
              label="Promień potwierdzania wizyty (m)"
              help={`Od ${VISIT_RADIUS_MIN_M} do ${VISIT_RADIUS_MAX_M} m.`}
              invalidHint={hint("visitRadiusM")}
            >
              {(aria) => (
                <input
                  {...aria}
                  name="visitRadiusM"
                  type="text"
                  inputMode="numeric"
                  value={radiusText}
                  onChange={(event) => setRadiusText(event.target.value)}
                  required
                  autoComplete="off"
                />
              )}
            </Field>
          </div>
        </details>
      </fieldset>
      <div className={styles.actions}>
        <button
          type="submit"
          className={`button button--primary ${styles.pending}`}
          aria-disabled={pending}
          onClick={(event) => {
            if (pending) {
              event.preventDefault();
            }
          }}
        >
          {props.mode === "create"
            ? pending
              ? "Dodawanie…"
              : "Dodaj miejsce do kolekcji"
            : pending
              ? "Zapisywanie…"
              : "Zapisz zmiany"}
        </button>
      </div>
    </form>
  );
}
