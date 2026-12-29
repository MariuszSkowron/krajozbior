import type { ActionLimit } from "@/features/identity/domain/action-rate-limit";

// The stash shows at most this many cards, the newest first (D-25); the page says so when more
// exist. The read takes one row more than that to know it.
export const MAX_CARDS_LISTED = 200;

// Abuse limit of marking cards as opened, counted per user (the same shape as the other writes
// of the explorer, D-T9: 60 per 10 minutes). A starting value, changeable without a decision of
// the owner.
export const CARD_OPEN_ACTION = "card_open";
export const cardOpenLimit: ActionLimit = { limit: 60, windowSeconds: 10 * 60 };
