import { NextResponse } from "next/server";
import { withUser } from "@/lib/auth/current-user";
import { saveDocument } from "@/features/documents/queries";
import { extractDocumentText, isSupportedDocument, supportedDocumentMessage } from "@/features/documents/extract-text";

const MAX_FILE_SIZE_BYTES = 3_000_000;

const badRequest = (error: string) => NextResponse.json({ error }, { status: 400 });

export const POST = withUser(async (request, { tenantId }) => {
  const file = (await request.formData()).get("file");
  if (!(file instanceof File)) return badRequest("Please choose a file to upload.");
  if (file.size === 0) return badRequest("The uploaded file is empty.");
  if (file.size > MAX_FILE_SIZE_BYTES) return badRequest("Keep uploads under 3 MB.");
  if (!isSupportedDocument(file)) return badRequest(supportedDocumentMessage());

  let text: string;
  try {
    text = await extractDocumentText(file);
  } catch (err) {
    console.warn("Document could not be parsed:", (err as Error).message);
    return badRequest("That file could not be read. It may be damaged or password protected.");
  }
  if (!text) return badRequest("Could not find readable text in that file.");

  const document = await saveDocument(tenantId, { filename: file.name, mimeType: file.type || null, text });
  return NextResponse.json({ document });
});
