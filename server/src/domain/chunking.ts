export interface Chunk {
  /** Where the text sits, such as "clinic policies > Cancellations > Late fees". */
  context: string;
  content: string;
}

const MAX_LENGTH = 800;
const OVERLAP = 120;

const HEADING = /^(#{1,6})\s+(.+?)\s*#*$/;
/** From the best place to cut to the worst. Each match is empty, so no characters are lost. */
const BOUNDARIES = [/(?<=\n\n)/, /(?<=\n)/, /(?<=[.!?]\s)/, /(?<=\s)/];
const HARD_CUT = new RegExp(`.{1,${MAX_LENGTH / 2}}`, "gsu");

const titleOf = (filename: string) => filename.replace(/\.[^.]+$/, "").replace(/[-_\s]+/g, " ").trim();

function splitSections(title: string, text: string): Chunk[] {
  const sections: Chunk[] = [];
  const headings: { level: number; text: string }[] = [];
  let lines: string[] = [];
  const flush = () => {
    const content = lines.join("\n").trim();
    if (content) sections.push({ context: [title, ...headings.map((heading) => heading.text)].join(" > "), content });
    lines = [];
  };
  for (const line of text.split(/\r?\n/)) {
    const [, marks, heading] = HEADING.exec(line) ?? [];
    if (!marks || !heading) {
      lines.push(line);
      continue;
    }
    flush();
    while ((headings.at(-1)?.level ?? 0) >= marks.length) headings.pop();
    headings.push({ level: marks.length, text: heading });
  }
  flush();
  return sections;
}

function splitToFit(text: string, boundary = 0): string[] {
  if (text.length <= MAX_LENGTH) return [text];
  const separator = BOUNDARIES[boundary];
  if (!separator) return text.match(HARD_CUT) ?? [];
  return text.split(separator).flatMap((piece) => splitToFit(piece, boundary + 1));
}

function mergePieces(pieces: string[]): string[] {
  const merged: string[] = [];
  const lengthOf = (parts: string[]) => parts.reduce((sum, part) => sum + part.length, 0);
  const current: string[] = [];
  for (const piece of pieces) {
    if (lengthOf(current) + piece.length > MAX_LENGTH) {
      merged.push(current.join(""));
      while (current.length && (lengthOf(current) > OVERLAP || lengthOf(current) + piece.length > MAX_LENGTH)) current.shift();
    }
    current.push(piece);
  }
  merged.push(current.join(""));
  return merged.map((text) => text.trim()).filter(Boolean);
}

export function chunkDocument(filename: string, text: string): Chunk[] {
  return splitSections(titleOf(filename), text)
    .flatMap(({ context, content }) => mergePieces(splitToFit(content)).map((part) => ({ context, content: part })));
}
