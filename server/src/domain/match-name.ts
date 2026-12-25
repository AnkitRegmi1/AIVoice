const words = (text: string) => new Set(text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
const within = (part: Set<string>, whole: Set<string>) => [...part].every((word) => whole.has(word));

/**
 * The option a caller means: "deep tissue" finds "Deep tissue massage". Whole words only, so that
 * "Susana" never finds "Ana". Null when nothing fits, or when more than one does.
 */
export function matchName<Option extends { name: string }>(options: Option[], wanted: string): Option | null {
  const asked = words(wanted);
  if (!asked.size) return null;
  const scored = options.map((option) => ({ option, name: words(option.name) }));
  const exact = scored.filter(({ name }) => name.size === asked.size && within(name, asked));
  const found = exact.length ? exact : scored.filter(({ name }) => name.size && (within(name, asked) || within(asked, name)));
  return found.length === 1 ? found[0]!.option : null;
}
