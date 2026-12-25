import { parse as parseCsv } from "csv-parse/sync";
import { PDFParse } from "pdf-parse";
import TurndownService from "turndown";

const TYPE_BY_EXTENSION: Record<string, string> = {
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".csv": "text/csv",
  ".json": "application/json",
  ".html": "text/html",
  ".xml": "application/xml",
  ".pdf": "application/pdf",
};
const SUPPORTED_TYPES = new Set([...Object.values(TYPE_BY_EXTENSION), "text/xml"]);

const htmlToMarkdown = new TurndownService({ headingStyle: "atx", bulletListMarker: "-" }).remove(["script", "style", "noscript", "title"]);

/** The extension decides when there is one: Windows reports .csv files as Excel. */
function documentType({ name, type }: File): string | null {
  const extension = Object.keys(TYPE_BY_EXTENSION).find((ext) => name.toLowerCase().endsWith(ext));
  if (extension) return TYPE_BY_EXTENSION[extension];
  return SUPPORTED_TYPES.has(type) ? type : null;
}

export const isSupportedDocument = (file: File): boolean => documentType(file) !== null;

export function supportedDocumentMessage(): string {
  return "Supported formats: .txt, .md, .csv, .json, .html, .xml, and .pdf.";
}

export function normalizeDocumentText(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/[\t\u0000\u00a0]/g, " ")
    .replace(/ {2,}/g, " ")
    .replace(/ +\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Repeats the column names in every row, so a row still makes sense when it is found on its own. */
function describeCsv(text: string): string {
  const [header = [], ...rows]: string[][] = parseCsv(text, { bom: true, skip_empty_lines: true, relax_column_count: true, trim: true });
  if (rows.length === 0) return header.join(", ");
  return rows
    .map((row) => row.flatMap((value, i) => (value ? [header[i] ? `${header[i]}: ${value}` : value] : [])).join("; "))
    .join("\n");
}

async function readPdf(file: File): Promise<string> {
  const parser = new PDFParse({ data: Buffer.from(await file.arrayBuffer()) });
  try {
    return (await parser.getText({ pageJoiner: "" })).text;
  } finally {
    await parser.destroy();
  }
}

export async function extractDocumentText(file: File): Promise<string> {
  const read = async () => {
    switch (documentType(file)) {
      case "application/pdf": return readPdf(file);
      case "text/csv": return describeCsv(await file.text());
      // Markdown keeps the headings, which the indexer uses to tell sections apart.
      case "text/html": return htmlToMarkdown.turndown(await file.text());
      default: return file.text();
    }
  };
  return normalizeDocumentText(await read());
}
