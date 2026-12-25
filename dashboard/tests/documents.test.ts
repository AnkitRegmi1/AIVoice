import assert from "node:assert/strict";
import { test } from "node:test";
import { extractDocumentText, isSupportedDocument } from "../features/documents/extract-text.ts";

const extract = (name: string, content: string, type = "") => extractDocumentText(new File([content], name, { type }));

test("each row of a spreadsheet carries its column names", async () => {
  const csv = '\ufeffService,Minutes,Price\r\n"Massage, deep tissue",60,$110\r\nHot stone,,$130\r\n';
  assert.equal(await extract("prices.csv", csv, "application/vnd.ms-excel"),
    "Service: Massage, deep tissue; Minutes: 60; Price: $110\nService: Hot stone; Price: $130");
});

test("web pages keep their headings and lose their markup and scripts", async () => {
  const text = await extract("faq.html", "<style>p{color:red}</style><h2>Parking</h2><p>Free&nbsp;behind the building.</p><script>track()</script>");
  assert.equal(text, "## Parking\n\nFree behind the building.");
});

test("text is tidied without joining paragraphs", async () => {
  assert.equal(await extract("a.txt", "One\u0000  two \r\n\r\n\r\n\r\nThree\tfour\n"), "One two\n\nThree four");
});

test("only readable formats are accepted", () => {
  assert.ok(isSupportedDocument(new File(["x"], "NOTES.MD")));
  assert.ok(isSupportedDocument(new File(["x"], "notes", { type: "text/plain" })));
  assert.ok(!isSupportedDocument(new File(["x"], "photo.png", { type: "image/png" })));
});
