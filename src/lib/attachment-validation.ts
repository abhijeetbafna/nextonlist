// Shared attachment policy for task attachments. Files are stored locally in
// IndexedDB (see local-db.ts) — this allowlist is the single policy source.

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB

const ALLOWED_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "application/pdf",
  "text/plain",
  "text/csv",
  "text/markdown",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/zip",
]);

const ALLOWED_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "avif",
  "pdf",
  "txt",
  "csv",
  "md",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
  "zip",
]);

/** Value for the <input accept="..."> attribute, kept in sync with the allowlists above. */
export const ATTACHMENT_ACCEPT = [
  ...[...ALLOWED_EXTENSIONS].map((ext) => `.${ext}`),
  ...ALLOWED_TYPES,
].join(",");

export interface AttachmentCandidate {
  name: string;
  type: string;
  size: number;
}

export type AttachmentValidation = { ok: true } | { ok: false; error: string };

export function validateAttachment(file: AttachmentCandidate): AttachmentValidation {
  if (!file || typeof file.size !== "number" || !Number.isFinite(file.size)) {
    return { ok: false, error: "Invalid file." };
  }
  if (file.size === 0) return { ok: false, error: "That file is empty." };
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return { ok: false, error: "Attachments must be 10 MB or smaller." };
  }
  const ext = file.name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";
  // Some browsers report an empty MIME type (e.g. for .md); accept when either
  // signal is allowlisted, reject when neither is (executables, HTML, SVG...).
  if (!ALLOWED_TYPES.has(file.type) && !ALLOWED_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      error:
        "That file type isn't allowed. Use an image, PDF, document, spreadsheet, text or zip file.",
    };
  }
  return { ok: true };
}

/** Strip any path components / unsafe characters from a user-supplied file name. */
export function sanitizeAttachmentName(name: string): string {
  const base = name.replace(/\\/g, "/").split("/").filter(Boolean).pop() ?? "file";
  const cleaned = base
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[^\w.-]+/g, "-")
    .replace(/^\.+/, "")
    .replace(/-{2,}/g, "-");
  const trimmed = cleaned.length > 120 ? cleaned.slice(-120) : cleaned;
  return trimmed && trimmed !== "." ? trimmed : "file";
}
