import type { LegendaryCardContent } from "@/design-system/components/legendary-card";
import type { PlaceCover } from "@/features/catalog/application/catalog-types";
import type { StashCard } from "@/features/cards/application/cards-types";
import { formatCardDate } from "@/features/cards/domain/card-date";
import { cardPhotoSources } from "@/features/cards/domain/card-photo";
import type { CardCategory } from "@/features/events/domain/card-category";
import { PhotoCreditText } from "@/features/photos/ui/photo-credit";

// Karta w postaci do wysłania z serwera do przeglądarki: same teksty i liczby (data już
// sformatowana w czasie polskim), bez identyfikatora osoby. Wspólna dla skrytki, „Moich kolekcji”
// i strony kolekcji.
export type CardView = Readonly<{
  id: string;
  eventName: string;
  collectionTitle: string;
  placeName: string;
  category: CardCategory;
  dateLabel: string;
  opened: boolean;
  /** Miejsce publiczne, do którego wolno prowadzić; inaczej `null`. */
  placeId: string | null;
  cover: PlaceCover | null;
}>;

export function toCardView(card: StashCard): CardView {
  return {
    id: card.id,
    eventName: card.eventName,
    collectionTitle: card.collectionTitle,
    placeName: card.placeName,
    category: card.category,
    dateLabel: formatCardDate(card.grantedAt),
    opened: card.openedAt !== null,
    placeId: card.placeId,
    cover: card.cover,
  };
}

export function cardContent(card: CardView): LegendaryCardContent {
  const base = {
    eventName: card.eventName,
    collectionTitle: card.collectionTitle,
    placeName: card.placeName,
    dateLabel: card.dateLabel,
    category: card.category,
  };

  return card.cover === null
    ? base
    : {
        ...base,
        photo: cardPhotoSources(card.cover),
        photoCredit: <PhotoCreditText photo={card.cover} />,
      };
}
