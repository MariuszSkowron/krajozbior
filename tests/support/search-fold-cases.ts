// The table of the folding cases (text, folded text) shared by the unit test of
// `foldSearchText` and the integration test that runs `foldSql` on the database:
// both must give the same answer (D-E12-3). Spelling is folded too: after lowering, u to o
// (ó is o, so "ó", "o" and "u" meet), then rz to z and ch to h, in this order, the same in
// SQL and in TypeScript.
export const FOLD_CASES: readonly (readonly [string, string])[] = [
  ["ŁÓDŹ", "lodz"],
  ["Łódź", "lodz"],
  ["Wieża", "wieza"],
  ["WIEŻA", "wieza"],
  ["Wierza", "wieza"],
  ["Żuławy", "zolawy"],
  ["ŻUŁAWY", "zolawy"],
  ["Gdańsk Śródmieście", "gdansk srodmiescie"],
  ["ĄĆĘŁŃÓŚŹŻ ąćęłńóśźż", "acelnoszz acelnoszz"],
  ["Zamek w Gniewie", "zamek w gniewie"],
  ["Kościół", "kosciol"],
  ["Ruiny murów", "roiny morow"],
  // Neighbouring replacements: the order (rz, then ch) is the same on both sides.
  ["Krzyż", "kzyz"],
  ["Chrzanów", "hzanow"],
  ["KRZYŻ CHRZAN", "kzyz hzan"],
  ["rzrz chch rzch", "zz hh zh"],
  ["Morze i może", "moze i moze"],
  // Capitals of other Latin alphabets are lowered by the table, in any collation (m6).
  ["MÜLLER", "müller"],
  ["Čapek ŠKODA", "čapek škoda"],
];
