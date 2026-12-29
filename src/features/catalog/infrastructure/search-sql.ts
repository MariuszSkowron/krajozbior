import type { SearchWord } from "../domain/search";

// The relevance of the public search is counted by the database before the limit (E12-2, so
// the best results are not cut away). Only values go into the query as parameters; the text of
// the SQL is built from constants and the number of words (at most SEARCH_MAX_WORDS).

const LIKE = `like ? escape '\\'`;

/** Weights of one word in one text: the start of the text, the start of a word, the middle of a word. */
const WEIGHT_AT_START = 8;
const WEIGHT_AT_WORD = 6;
const WEIGHT_STEM = 4;
const WEIGHT_INSIDE = 1;
/** A word met by the name of a voivodeship of the collection. */
const WEIGHT_REGION = 2;
/** The whole title or name equals the phrase. */
const BONUS_EQUAL = 5;

export type SearchField = Readonly<{
  /** Name of the normalised text in the inner query (`f.<alias>`). */
  alias: string;
  /** The weight is multiplied: the title or name counts 3 times, the address and summary once. */
  multiplier: number;
}>;

/** The weight of a word in a text: the best of the patterns that match, times the multiplier. */
function fieldWeight(field: SearchField, word: SearchWord, params: unknown[]): string {
  const alias = `f.${field.alias}`;

  params.push(word.atStart, word.atWord);

  // The stem is the start of an inflected form ("zamk" in "zamku"); it weighs less than the word.
  const stem = word.stemAtWord;

  if (stem !== null) {
    params.push(stem);
  }

  params.push(word.inside);

  return `(case when ${alias} ${LIKE} then ${WEIGHT_AT_START * field.multiplier}
                when ${alias} ${LIKE} then ${WEIGHT_AT_WORD * field.multiplier}
                ${stem === null ? "" : `when ${alias} ${LIKE} then ${WEIGHT_STEM * field.multiplier}`}
                when ${alias} ${LIKE} then ${WEIGHT_INSIDE * field.multiplier}
                else 0 end)`;
}

/** Collections only: a word met by the name of a voivodeship of the collection weighs 2. */
function regionWeight(word: SearchWord, params: unknown[]): string | null {
  if (word.namedRegions.length === 0) {
    return null;
  }

  const regions = JSON.stringify(word.namedRegions);

  params.push(regions, regions);

  return `(case when c.region in (select jsonb_array_elements_text(?::jsonb))
                  or c.extra_regions && array(select jsonb_array_elements_text(?::jsonb))
                then ${WEIGHT_REGION} else 0 end)`;
}

export type SearchMatchSql = Readonly<{
  /** `cross join lateral (...) m`; `m.w0..` are the weights of the words, `m.pos`, `m.len` the tie-breakers. */
  lateral: string;
  /** Every word has a weight above 0. */
  where: string;
  /** The sum of the weights and the bonus. */
  score: string;
  /** Best first, then the earlier match in the title, then the shorter title. */
  orderBy: string;
}>;

/**
 * The lateral join that counts the relevance of a row. `texts` are the SQL expressions of the
 * normalised texts, in the order of `fields` (alias `t` first: the title or name). The params
 * come in the order of the placeholders: those of the lateral first. `regionWords`: the
 * collections look at the voivodeship names, the places do not.
 */
export function buildSearchMatch(
  texts: readonly string[],
  fields: readonly SearchField[],
  words: readonly SearchWord[],
  normalized: string,
  withRegions: boolean,
  params: unknown[],
): SearchMatchSql {
  const weights = words.map((word, index) => {
    const parts = fields.map((field) => fieldWeight(field, word, params));
    const region = withRegions ? regionWeight(word, params) : null;

    return `greatest(${[...parts, ...(region === null ? [] : [region])].join(", ")}) as w${index}`;
  });

  params.push(normalized);
  // Position of the first word or stem in the title (0 = not there: last), the earlier the
  // better. The stem is not part of the word itself ("zamk" is not in "zamek"), so both count.
  const searched = words.flatMap((word) =>
    word.stem === null ? [word.folded] : [word.folded, word.stem],
  );
  const positions = searched.map(() => `nullif(position(? in f.t), 0)`).join(", ");

  params.push(...searched);

  const names = words.map((_, index) => `m.w${index}`);
  const sum = names.join(" + ");

  return {
    lateral: `cross join lateral (
      select ${weights.join(",\n             ")},
             (case when f.t = ? then ${BONUS_EQUAL} else 0 end) as bonus,
             coalesce(least(${positions}), 9999) as pos,
             length(f.t) as len
        from (select ${texts.map((text, index) => `${text} as ${fields[index]!.alias}`).join(", ")}) f
    ) m`,
    where: names.map((name) => `${name} > 0`).join(" and "),
    score: `(${sum} + m.bonus)`,
    orderBy: `(${sum} + m.bonus) desc, m.pos, m.len`,
  };
}
