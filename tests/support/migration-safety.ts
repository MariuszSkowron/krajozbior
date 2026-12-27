// Finds steps of a migration that break the version of the application from before it. That version
// keeps working on the new schema for a while during every deployment, and for good after a failed
// one (`-Commit` goes back to the previous code, never to the previous schema). The rule and the way
// around it (two releases) are in docs/engineering.md, "Migracje w dwóch krokach".
//
// It reads the text of the SQL, so it is a net for the common mistakes, not a proof. What it does not
// see is listed in docs/engineering.md next to the rule; a reviewer still checks that.

const PART = String.raw`(?:"[^"]+"|[a-z_][\w$]*)`;
const NAME = `${PART}(?:\\.${PART})?`;

// One pass over constants, comments and dollar-quoted text, so none of them is read inside another.
const QUOTED = /'(?:[^']|'')*'|--[^\n]*|\/\*[\s\S]*?\*\/|(\$\w*\$)[\s\S]*?\1/g;

const tidy = (sql: string) => sql.replace(/\s+/g, " ").trim().toLowerCase();
const plain = (name: string) => name.replace(/^public\./, "");

// The statements as they matter for the schema. Constants, comments and bodies of functions say
// nothing about it. A DO block runs at once, so its whole text is returned apart.
function read(sql: string): { text: string; blocks: string[] } {
  const blocks: string[] = [];
  const text = sql.replace(QUOTED, (quoted, tag: string | undefined, offset: number) => {
    if (quoted.startsWith("'")) return "''";
    if (tag === undefined) return " ";
    if (/\bdo\s+(language\s+\w+\s+)?$/i.test(sql.slice(Math.max(0, offset - 60), offset))) {
      blocks.push(tidy(quoted.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, " ")));
    }

    return " body ";
  });

  return { text: tidy(text), blocks };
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

// The arguments a caller gives, from the text right after the name of a function: at least `min`
// (the others have default values), at most `max`. `undefined` without a list.
function argumentsOf(rest: string): { min: number; max: number } | undefined {
  if (!rest.trimStart().startsWith("(")) {
    return undefined;
  }

  const text = rest.trimStart();
  let depth = 0;
  let end = 0;

  for (; end < text.length; end += 1) {
    if (text[end] === "(") depth += 1;
    if (text[end] === ")") depth -= 1;
    if (depth === 0) break;
  }

  const given = split(text.slice(1, end), ",").filter((argument) => !argument.startsWith("out "));

  return {
    min: given.filter((argument) => !/\bdefault\b|=/.test(argument)).length,
    max: given.length,
  };
}

type Known = Readonly<{
  /** Tables created here: the previous version does not know them. */
  tables: ReadonlySet<string>;
  /** `table.column` that gets a default value here, so an old insert without it still works. */
  defaults: ReadonlySet<string>;
}>;

const ALTER_TABLE = new RegExp(`^alter table (?:if exists )?(?:only )?(${NAME}) (.*)$`);
const ADD_COLUMN = new RegExp(
  `^add (?!constraint\\b|check\\b|foreign key\\b|unique\\b|primary key\\b|exclude\\b)(?:column )?(?:if not exists )?(${PART}) (.*)$`,
);
const ALTER_COLUMN = new RegExp(`^alter (?:column )?(${PART}) (.*)$`);
const HAS_DEFAULT = /\b(default (?!null\b)|generated\b)/;

function known(statements: readonly string[]): Known {
  const tables = new Set<string>();
  const defaults = new Set<string>();

  for (const statement of statements) {
    const created = new RegExp(`^create (?:\\w+ )?table (?:if not exists )?(${NAME})`).exec(
      statement,
    );

    if (created !== null) tables.add(plain(created[1]!));

    const altered = ALTER_TABLE.exec(statement);

    for (const action of altered === null ? [] : split(altered[2]!, ",")) {
      const added = ADD_COLUMN.exec(action);
      const changed = ALTER_COLUMN.exec(action);

      if (added !== null && HAS_DEFAULT.test(added[2]!)) {
        defaults.add(`${plain(altered![1]!)}.${added[1]}`);
      }
      if (changed !== null && /^set default (?!null\b)/.test(changed[2]!)) {
        defaults.add(`${plain(altered![1]!)}.${changed[1]}`);
      }
    }
  }

  return { tables, defaults };
}

function tableProblems(statement: string, { tables, defaults }: Known): string[] {
  const altered = ALTER_TABLE.exec(statement);

  if (altered === null || tables.has(plain(altered[1]!))) {
    return [];
  }

  const table = plain(altered[1]!);

  return split(altered[2]!, ",").flatMap((action) => {
    if (/^drop (?!constraint\b)/.test(action)) {
      return [`usuwa kolumnę: ${action}`];
    }
    if (/^rename (?!constraint\b)/.test(action)) {
      return [`zmienia nazwę: ${action}`];
    }
    if (/^set schema\b/.test(action)) {
      return [`przenosi tabelę: ${action}`];
    }

    const added = ADD_COLUMN.exec(action);

    if (added !== null) {
      return /\b(not null|primary key)\b/.test(added[2]!) && !HAS_DEFAULT.test(added[2]!)
        ? [`dodaje wymaganą kolumnę bez wartości domyślnej: ${action}`]
        : [];
    }

    const changed = ALTER_COLUMN.exec(action);

    if (changed === null) {
      return [];
    }
    if (/^(set data )?type\b/.test(changed[2]!)) {
      return [`zmienia typ kolumny: ${action}`];
    }
    if (/^drop (default|identity|expression)\b/.test(changed[2]!)) {
      return [`zabiera wartość domyślną: ${action}`];
    }

    // The previous version does not fill a column it does not know: only a default value helps.
    return /^set not null\b/.test(changed[2]!) && !defaults.has(`${table}.${changed[1]}`)
      ? [`wymaga wartości, której poprzednia wersja nie poda: ${action}`]
      : [];
  });
}

/** The steps that break the previous version of the application, in Polish, for the message of the test. */
export function unsafeMigrationSteps(queries: readonly string[]): string[] {
  const parts = queries.map(read);
  const statements = parts.flatMap(({ text }) => split(text, ";"));
  const context = known(statements);
  const created = statements.flatMap((statement) => {
    const match = new RegExp(`^create (?:or replace )?(?:function|procedure) (${NAME})(.*)$`).exec(
      statement,
    );

    return match === null ? [] : [{ name: plain(match[1]!), args: argumentsOf(match[2]!) }];
  });

  const inBlocks = parts
    .flatMap(({ blocks }) => blocks)
    .filter((block) =>
      /\b(drop (table|column|schema|type|view|function)|rename (to|column)|truncate|set not null)\b/.test(
        block,
      ),
    )
    .map((block) => `zmienia schemat w bloku DO: ${block.slice(0, 120)}`);

  const inStatements = statements.flatMap((statement) => {
    if (
      /^drop (table|schema|type|domain|sequence|view|materialized view)\b/.test(statement) ||
      statement.startsWith("truncate ")
    ) {
      return [`usuwa: ${statement}`];
    }

    const dropped = /^drop (?:function|procedure|routine) (?:if exists )?(.*)$/.exec(statement);

    if (dropped !== null) {
      // The previous version calls it with as many arguments as before.
      return split(dropped[1]!, ",").flatMap((item) => {
        const match = new RegExp(`^(${NAME})(.*)$`).exec(item);
        const name = plain(match?.[1] ?? item);
        const before = argumentsOf(match?.[2] ?? "");
        const back = created.some(
          (now) =>
            now.name === name &&
            (before === undefined ||
              now.args === undefined ||
              (now.args.min <= before.max && before.max <= now.args.max)),
        );

        return back ? [] : [`usuwa funkcję albo zmienia jej argumenty: ${item}`];
      });
    }
    if (
      /^alter (function|procedure|view|materialized view|type|schema|sequence) .* (rename|set schema)\b/.test(
        statement,
      )
    ) {
      return [`zmienia nazwę: ${statement}`];
    }

    return tableProblems(statement, context);
  });

  return [...inStatements, ...inBlocks];
}
