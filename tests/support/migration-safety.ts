// Finds steps of a migration that break the version of the application from before it. That version
// keeps working on the new schema for a while during every deployment, and for good after a failed
// one (`-Commit` goes back to the previous code, never to the previous schema). The rule and the way
// around it (two releases) are in docs/engineering.md, "Migracje w dwóch krokach".
//
// It reads the text of the SQL, so it does not see everything: narrower privileges, a new CHECK, a
// changed result of a function or a statement built inside a DO block at run time still need a
// reviewer.

const NAME = String.raw`(?:"[^"]+"|[a-z_][\w$]*)(?:\.(?:"[^"]+"|[a-z_][\w$]*))?`;

// Comments, text constants and bodies of functions say nothing about the schema itself.
function readable(sql: string): string {
  return sql
    .replace(/\bas\s+(\$\w*\$)[\s\S]*?\1/gi, "as body")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n]*/g, " ")
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

// Splits at `separator` outside brackets.
function split(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let part = "";

  for (const char of text) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === separator && depth === 0) {
      parts.push(part.trim());
      part = "";
    } else {
      part += char;
    }
  }

  return [...parts, part.trim()].filter(Boolean);
}

function tableProblems(statement: string, addedColumns: ReadonlySet<string>): string[] {
  const table = new RegExp(`^alter table (?:if exists )?(?:only )?(${NAME}) (.*)$`).exec(statement);

  if (table === null) {
    return [];
  }

  return split(table[2]!, ",").flatMap((action) => {
    if (/^drop (?!constraint\b)/.test(action)) {
      return [`usuwa kolumnę: ${action}`];
    }
    if (/^rename (?!constraint\b)/.test(action)) {
      return [`zmienia nazwę: ${action}`];
    }
    if (
      /^add (?!constraint\b|check\b|foreign key\b|unique\b|primary key\b|exclude\b)/.test(action)
    ) {
      return /\bnot null\b/.test(action) && !/\b(default|generated)\b/.test(action)
        ? [`dodaje wymaganą kolumnę bez wartości domyślnej: ${action}`]
        : [];
    }

    const column = new RegExp(`^alter (?:column )?(${NAME}) (.*)$`).exec(action);

    if (column === null) {
      return [];
    }
    if (/^(set data )?type\b/.test(column[2]!)) {
      return [`zmienia typ kolumny: ${action}`];
    }
    if (/^drop default\b/.test(column[2]!)) {
      return [`zabiera wartość domyślną: ${action}`];
    }

    // A column of the same migration is unknown to the previous version.
    return /^set not null\b/.test(column[2]!) && !addedColumns.has(column[1]!)
      ? [`wymaga wartości w istniejącej kolumnie: ${action}`]
      : [];
  });
}

/** The steps that break the previous version of the application, in Polish, for the message of the test. */
export function unsafeMigrationSteps(queries: readonly string[]): string[] {
  const statements = queries.flatMap((query) => split(readable(query), ";"));
  const text = statements.join("; ");
  const addedColumns = new Set(
    [...text.matchAll(new RegExp(`\\badd (?:column )?(?:if not exists )?(${NAME}) `, "g"))].map(
      (match) => match[1]!,
    ),
  );
  const createdFunctions = new Set(
    [...text.matchAll(new RegExp(`\\bcreate (?:or replace )?function (${NAME})`, "g"))].map(
      (match) => match[1]!.replace(/^public\./, ""),
    ),
  );

  return statements.flatMap((statement) => {
    // `do $$ … $$` is not a function body: its text stays and is searched as a whole.
    if (statement.startsWith("do ")) {
      return /\b(drop (table|column|schema|type|view)|rename (to|column)|truncate)\b/.test(
        statement,
      )
        ? [`zmienia schemat w bloku DO: ${statement.slice(0, 120)}`]
        : [];
    }

    const dropped =
      /^drop (table|schema|type|domain|sequence|view|materialized view)\b/.exec(statement) ??
      /^(truncate)\b/.exec(statement);

    if (dropped !== null) {
      return [`usuwa: ${statement}`];
    }

    const droppedFunction = new RegExp(`^drop function (?:if exists )?(${NAME})`).exec(statement);

    if (droppedFunction !== null) {
      return createdFunctions.has(droppedFunction[1]!.replace(/^public\./, ""))
        ? []
        : [`usuwa funkcję: ${statement}`];
    }
    if (
      /^alter (function|view|materialized view|type|schema|sequence) .* rename\b/.test(statement)
    ) {
      return [`zmienia nazwę: ${statement}`];
    }

    return tableProblems(statement, addedColumns);
  });
}
