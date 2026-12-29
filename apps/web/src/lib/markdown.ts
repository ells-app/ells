/** The little of markdown a result document uses. Everything becomes text in React elements, never HTML. */
export type Block =
  | { kind: "heading"; level: number; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "code"; text: string }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "table"; rows: string[][] };

const HEADING = /^(#{1,6})\s+(.*)$/;
const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBER = /^\s*\d+[.)]\s+(.*)$/;
const TABLE = /^\s*\|(.*)\|\s*$/;
const RULE_ROW = /^[\s|:-]+$/;

export function markdownBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  const take = (pattern: RegExp) => {
    const got: string[] = [];
    while (i < lines.length && pattern.test(lines[i])) got.push(pattern.exec(lines[i++])![1]);
    return got;
  };
  while (i < lines.length) {
    const line = lines[i];
    const heading = HEADING.exec(line);
    if (!line.trim()) i += 1;
    else if (line.startsWith("```")) {
      const body: string[] = [];
      for (i += 1; i < lines.length && !lines[i].startsWith("```"); i += 1) body.push(lines[i]);
      i += 1;
      blocks.push({ kind: "code", text: body.join("\n") });
    } else if (heading) {
      blocks.push({ kind: "heading", level: heading[1].length, text: heading[2] });
      i += 1;
    } else if (BULLET.test(line)) blocks.push({ kind: "list", ordered: false, items: take(BULLET) });
    else if (NUMBER.test(line)) blocks.push({ kind: "list", ordered: true, items: take(NUMBER) });
    else if (TABLE.test(line)) {
      const rows = take(TABLE).filter((r) => !RULE_ROW.test(r)).map((r) => r.split("|").map((c) => c.trim()));
      blocks.push({ kind: "table", rows });
    } else {
      const body: string[] = [];
      while (i < lines.length && lines[i].trim() && !lines[i].startsWith("```") && ![HEADING, BULLET, NUMBER, TABLE].some((p) => p.test(lines[i]))) body.push(lines[i++]);
      blocks.push({ kind: "paragraph", text: body.join("\n") });
    }
  }
  return blocks;
}

export function inlineParts(text: string): { kind: "text" | "bold" | "code"; text: string }[] {
  return text
    .split(/(\*\*[^*]+\*\*|`[^`]+`)/)
    .filter(Boolean)
    .map((part) =>
      part.startsWith("**") && part.endsWith("**") && part.length > 4
        ? { kind: "bold" as const, text: part.slice(2, -2) }
        : part.startsWith("`") && part.endsWith("`") && part.length > 2
          ? { kind: "code" as const, text: part.slice(1, -1) }
          : { kind: "text" as const, text: part },
    );
}

/** The blocks under a card that already shows `title`: a first heading saying the same is left out. */
export function withoutTitle(blocks: Block[], title: string | undefined): Block[] {
  const [first] = blocks;
  const same = first?.kind === "heading" && first.text.replace(/\*\*/g, "").trim() === title?.trim();
  return same ? blocks.slice(1) : blocks;
}
