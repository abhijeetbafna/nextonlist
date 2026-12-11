import { describe, expect, it } from "vitest";
import {
  validateAttachment,
  sanitizeAttachmentName,
  MAX_ATTACHMENT_BYTES,
} from "./attachment-validation";

describe("validateAttachment", () => {
  it("accepts a small PDF", () => {
    expect(validateAttachment({ name: "notes.pdf", type: "application/pdf", size: 1024 }).ok).toBe(
      true,
    );
  });

  it("accepts by extension when the browser reports no MIME type", () => {
    expect(validateAttachment({ name: "readme.md", type: "", size: 10 }).ok).toBe(true);
  });

  it("rejects executables and HTML/SVG payloads", () => {
    expect(
      validateAttachment({ name: "evil.exe", type: "application/octet-stream", size: 10 }).ok,
    ).toBe(false);
    expect(validateAttachment({ name: "x.html", type: "text/html", size: 10 }).ok).toBe(false);
    expect(validateAttachment({ name: "x.svg", type: "image/svg+xml", size: 10 }).ok).toBe(false);
  });

  it("rejects empty and oversized files", () => {
    expect(validateAttachment({ name: "a.pdf", type: "application/pdf", size: 0 }).ok).toBe(false);
    expect(
      validateAttachment({ name: "a.pdf", type: "application/pdf", size: MAX_ATTACHMENT_BYTES + 1 })
        .ok,
    ).toBe(false);
  });
});

describe("sanitizeAttachmentName", () => {
  it("strips directory components and unsafe characters", () => {
    expect(sanitizeAttachmentName("../../etc/passwd")).toBe("passwd");
    expect(sanitizeAttachmentName("my résumé (final).pdf")).not.toContain("(");
    expect(sanitizeAttachmentName("a/b\\c:d.txt")).toBe("c-d.txt");
  });

  it("never returns an empty or dot-only name", () => {
    expect(sanitizeAttachmentName("...")).toBe("file");
    expect(sanitizeAttachmentName("")).toBe("file");
  });
});
