"use client";

import { FileText, Trash2, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/Badge";
import { Button } from "@/components/Button";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Section } from "@/features/settings/Section";
import type { KnowledgeDocument } from "@/features/documents/queries";
import { formatDateTime } from "@/lib/format";
import { request } from "@/lib/request";

const ACCEPT = ".txt,.md,.csv,.json,.html,.xml,.pdf";
const POLL_MS = 3_000;

export function DocumentsSection({ documents, timeZone }: { documents: KnowledgeDocument[]; timeZone: string }) {
  const router = useRouter();
  const picker = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const waiting = documents.some(({ status }) => status === "pending");
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => router.refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, router]);

  async function upload(file: File) {
    setUploading(true);
    setMessage(null);
    const body = new FormData();
    body.set("file", file);
    try {
      await request("/api/documents", { method: "POST", body });
      setMessage({ ok: true, text: `${file.name} was added.` });
      router.refresh();
    } catch (err) {
      setMessage({ ok: false, text: (err as Error).message });
    } finally {
      setUploading(false);
    }
  }

  return (
    <Section id="documents" title="Documents" description="Sarah searches these when a caller asks about policies, prices or preparation. PDF or plain text, up to 3 MB.">
      <div className="panel">
        {documents.length ? (
          <ul className="divide-y divide-line">
            {documents.map((document) => (
              <li key={document.id} className="flex items-center gap-3 px-4 py-2.5">
                <FileText aria-hidden size={18} className="shrink-0 text-muted" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium" title={document.filename}>{document.filename}</p>
                  <p className="text-small text-muted">
                    {document.status === "failed" ? "Sarah cannot use this file yet. Add it again to retry." : `Added ${formatDateTime(document.uploaded_at, timeZone)}`}
                  </p>
                </div>
                {document.status === "pending" ? <Badge>Preparing…</Badge> : null}
                {document.status === "failed" ? <Badge tone="danger">Failed</Badge> : null}
                <ConfirmButton
                  compact
                  label={`Remove ${document.filename}`}
                  title={`Remove ${document.filename}?`}
                  body="Sarah stops using it from the next call. To bring it back you would need to add the file again."
                  action="Remove document"
                  onConfirm={async () => {
                    await request(`/api/documents/${document.id}`, { method: "DELETE" });
                    setMessage(null);
                    router.refresh();
                  }}
                >
                  <Trash2 aria-hidden size={16} />
                </ConfirmButton>
              </li>
            ))}
          </ul>
        ) : <p className="px-4 py-5 text-muted">No documents yet. Add a price list or your policies so Sarah can answer questions about them.</p>}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={picker}
          type="file"
          accept={ACCEPT}
          aria-label="Document to add"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = ""; // So that choosing the same file again is noticed.
            if (file) upload(file);
          }}
        />
        <Button disabled={uploading} onClick={() => picker.current?.click()}>
          <Upload aria-hidden size={16} /> {uploading ? "Adding…" : "Add document"}
        </Button>
        <p role="status" className={message && !message.ok ? "font-medium text-danger" : "text-muted"}>{message?.text}</p>
      </div>
    </Section>
  );
}
