import { THUMB_WIDTH } from "@/features/media/domain/limits";

// The photo of a place on a card (spec E6, D-56): the same files as the page of the place
// shows (`/media/p/<id>/main` and the thumbnail `w400`), untouched. The card is about 18 rem
// wide, so a narrow screen takes the thumbnail and a wide one the main file.
export type CardPhotoSource = Readonly<{
  photoId: string;
  width: number;
  height: number;
}>;

export type CardPhotoSources = Readonly<{
  src: string;
  srcSet: string | undefined;
  sizes: string | undefined;
  width: number;
  height: number;
}>;

export function cardPhotoSources(photo: CardPhotoSource): CardPhotoSources {
  const main = `/media/p/${photo.photoId}/main`;
  const thumb = `/media/p/${photo.photoId}/w400`;
  // A photo not wider than the thumbnail has no choice: one file.
  const hasChoice = photo.width > THUMB_WIDTH;

  return {
    src: main,
    srcSet: hasChoice ? `${thumb} ${THUMB_WIDTH}w, ${main} ${photo.width}w` : undefined,
    sizes: hasChoice ? "(min-width: 40rem) 18rem, 90vw" : undefined,
    width: photo.width,
    height: photo.height,
  };
}
