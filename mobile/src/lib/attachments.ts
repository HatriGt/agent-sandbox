import { File } from "expo-file-system";

/**
 * What rides with a message besides the words: pictures, PDFs, documents, and long passages
 * pasted into the composer. The mobile twin of web/src/lib/attachments.ts: the same model, the
 * same kinds, the same tail the agent reads at the end of the message, so a message sent from the
 * phone lands in the box and in the thread exactly like one sent from the console.
 *
 * Each attachment is held as a data URL (what the controller writes under /workspace/.attachments)
 * plus the few facts the chip needs. Pictures arrive from the image picker or the camera already
 * base64; everything else is a picked document read through expo-file-system.
 */
export type AttachmentKind = "image" | "pdf" | "text" | "file";

export interface Attachment {
  id: string;
  /** File name as it is written in the box: a safe stem plus the extension. */
  name: string;
  kind: AttachmentKind;
  mime: string;
  /** Bytes, decoded. */
  size: number;
  /** The bytes as a data URL, uploaded as-is. */
  dataUrl: string;
  /** Text attachments: the content, for the preview. */
  text?: string;
  /** Text attachments: line count, for the chip. */
  lines?: number;
  /** Came from the clipboard as text: the chip says so and can be put back into the text. */
  pasted?: boolean;
  /** What the chip is called, when the file name is not the point. */
  label?: string;
  /** What the agent is told about it, under its path. */
  note?: string;
}

/** Past either of these a paste is a document, not a sentence. */
export const PASTE_AS_FILE = { chars: 1500, lines: 30 } as const;
export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
export const MAX_ATTACHMENTS = 8;
/** Beyond this the preview shows the head of the text only; the whole file is still sent. */
export const PREVIEW_CHARS = 200_000;
/** Where uploads land inside the box, relative to /workspace (web: session-context.ts). */
export const ATTACHMENTS_DIR = ".attachments";

export function isLongPaste(text: string): boolean {
  if (text.length >= PASTE_AS_FILE.chars) return true;
  let lines = 1;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lines++;
  return lines >= PASTE_AS_FILE.lines;
}

export function countLines(text: string): number {
  if (!text) return 0;
  let n = 1;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return text.endsWith("\n") ? n - 1 : n;
}

const TEXT_EXT = new Set(["txt", "md", "markdown", "json", "jsonl", "csv", "tsv", "log", "xml", "yaml", "yml", "toml", "ini", "env", "cfg", "conf", "html", "htm", "css", "scss", "js", "jsx", "mjs", "cjs", "ts", "tsx", "py", "rb", "go", "rs", "java", "kt", "sh", "bash", "zsh", "sql", "graphql", "gql", "php", "c", "h", "cpp", "hpp", "cs", "swift", "diff", "patch", "svg", "tex", "rst", "properties"]);
const TEXT_MIME = /^(text\/|application\/(json|xml|javascript|x-sh|x-yaml|yaml|toml|sql|graphql|x-ndjson))/;
const IMAGE_EXT = ["png", "jpg", "jpeg", "gif", "webp"];

export function extOf(name: string): string {
  const base = name.slice(name.lastIndexOf("/") + 1).toLowerCase();
  return base.includes(".") ? base.slice(base.lastIndexOf(".") + 1) : "";
}

/** `report (final).PDF` → `report-final`: safe in a path and short enough to read. */
function safeStem(name: string, fallback: string): string {
  const stem = name.replace(/\.[^.]+$/, "").replace(/[^\w.-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 40);
  return stem || fallback;
}

/** UTF-8 bytes of a string, without relying on TextEncoder being present in the JS engine. */
function utf8Bytes(s: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
        i++;
      }
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 0x3f), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
  }
  return Uint8Array.from(out);
}

function bytesToBase64(bytes: Uint8Array): string {
  let s = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) s += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(s);
}

/** Decoded byte length of a base64 string, without decoding it. */
function base64Bytes(b64: string): number {
  const clean = b64.replace(/[\s=]/g, "");
  return Math.floor((clean.length * 3) / 4);
}

const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

/** What a pasted passage is: JSON when it parses, markdown when shaped like it, else plain text. */
export function pastedExtension(text: string): "json" | "md" | "txt" {
  const t = text.trim();
  if (/^[[{]/.test(t)) {
    try {
      JSON.parse(t);
      return "json";
    } catch {
      /* not JSON */
    }
  }
  if (/^#{1,6} /m.test(t) || /^```/m.test(t)) return "md";
  return "txt";
}

/** A passage from the clipboard as an attachment named `pasted-N.<ext>`. */
export function pastedTextAttachment(text: string, seq: number): Attachment {
  const ext = pastedExtension(text);
  const bytes = utf8Bytes(text);
  const mime = ext === "json" ? "application/json" : ext === "md" ? "text/markdown" : "text/plain";
  return { id: newId(), name: `pasted-${seq}.${ext}`, kind: "text", mime, size: bytes.length, dataUrl: `data:${mime};base64,${bytesToBase64(bytes)}`, text, lines: countLines(text), pasted: true };
}

export type AttachmentResult = { ok: true; attachment: Attachment } | { ok: false; reason: string };

/** A picked image (library or camera) whose base64 the picker already produced. */
export function imageAttachment(a: { base64: string; mimeType?: string | null; fileName?: string | null }, seq: number): AttachmentResult {
  const size = base64Bytes(a.base64);
  const name = a.fileName ?? "";
  if (size === 0) return { ok: false, reason: `${name || "That image"} is empty` };
  if (size > MAX_ATTACHMENT_BYTES) return { ok: false, reason: `${name || "That image"} is over 8 MB` };
  const ext = extOf(name);
  const mime = a.mimeType || (ext ? `image/${ext === "jpg" ? "jpeg" : ext}` : "image/jpeg");
  const outExt = (mime.split("/")[1] || ext || "jpg").replace("jpeg", "jpg").replace(/[^a-z0-9]/g, "") || "jpg";
  return { ok: true, attachment: { id: newId(), name: `${safeStem(name, `photo-${seq}`)}.${outExt}`, kind: "image", mime, size, dataUrl: `data:${mime};base64,${a.base64}` } };
}

/** Whether a decoded text reads as text: no NUL and few replacement characters in its head. */
function looksText(text: string): boolean {
  const head = text.slice(0, 8192);
  if (head.includes("\u0000")) return false;
  let bad = 0;
  for (let i = 0; i < head.length; i++) if (head.charCodeAt(i) === 0xfffd) bad++;
  return bad * 200 < Math.max(1, head.length);
}

/**
 * A document from the system picker as an attachment: the kind by type, then by extension, then
 * by sniffing. The bytes are read from the picker's cached copy through expo-file-system.
 */
export async function pickedToAttachment(asset: { uri: string; name?: string | null; size?: number | null; mimeType?: string | null }): Promise<AttachmentResult> {
  const name = asset.name || asset.uri.slice(asset.uri.lastIndexOf("/") + 1) || "";
  const file = new File(asset.uri);
  const size = asset.size ?? file.size ?? 0;
  if (size === 0) return { ok: false, reason: `${name || "That file"} is empty` };
  if (size > MAX_ATTACHMENT_BYTES) return { ok: false, reason: `${name || "That file"} is over 8 MB` };
  const ext = extOf(name);
  const type = asset.mimeType || "";
  if (type.startsWith("image/") || IMAGE_EXT.includes(ext)) {
    const b64 = await file.base64();
    const mime = type || `image/${ext === "jpg" ? "jpeg" : ext}`;
    const outExt = (mime.split("/")[1] || ext || "png").replace("jpeg", "jpg").replace(/[^a-z0-9]/g, "") || "png";
    return { ok: true, attachment: { id: newId(), name: `${safeStem(name, "image")}.${outExt}`, kind: "image", mime, size, dataUrl: `data:${mime};base64,${b64}` } };
  }
  // The chip keeps the file's own name; the box gets the safe one.
  const label = (safe: string) => (name && name !== safe ? { label: name } : {});
  if (type === "application/pdf" || ext === "pdf") {
    const b64 = await file.base64();
    const safe = `${safeStem(name, "document")}.pdf`;
    return { ok: true, attachment: { id: newId(), name: safe, kind: "pdf", mime: "application/pdf", size, dataUrl: `data:application/pdf;base64,${b64}`, ...label(safe) } };
  }
  const maybeText = TEXT_MIME.test(type) || TEXT_EXT.has(ext) || !type || type === "application/octet-stream";
  if (maybeText) {
    const text = await file.text();
    if (looksText(text)) {
      const mime = TEXT_MIME.test(type) ? type : ext === "json" ? "application/json" : ext === "md" ? "text/markdown" : "text/plain";
      const safe = `${safeStem(name, "file")}.${ext || "txt"}`;
      const b64 = await file.base64();
      return { ok: true, attachment: { id: newId(), name: safe, kind: "text", mime, size, dataUrl: `data:${mime};base64,${b64}`, text, lines: countLines(text), ...label(safe) } };
    }
  }
  // Anything else (a spreadsheet, an archive, a binary dump): the agent can still open it in the box.
  const b64 = await file.base64();
  const mime = type || "application/octet-stream";
  const safe = ext ? `${safeStem(name, "file")}.${ext}` : safeStem(name, "file");
  return { ok: true, attachment: { id: newId(), name: safe, kind: "file", mime, size, dataUrl: `data:${mime};base64,${b64}`, ...label(safe) } };
}

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

/** The type word on a chip: `JSON`, `PDF`, `PNG`, `TXT`. */
export function attachmentType(a: Pick<Attachment, "name" | "kind" | "mime">): string {
  const ext = extOf(a.name);
  if (ext) return ext.toUpperCase();
  return a.kind === "pdf" ? "PDF" : a.kind === "image" ? "IMAGE" : a.kind === "text" ? "TXT" : "FILE";
}

/** The chip's second line: `JSON · 240 lines · 12 KB`. */
export function describeAttachment(a: Attachment): string {
  const parts = [attachmentType(a)];
  if (a.lines !== undefined) parts.push(`${a.lines} ${a.lines === 1 ? "line" : "lines"}`);
  parts.push(fmtBytes(a.size));
  return parts.join(" · ");
}

/** The chip's first line: "Pasted text" for a paste, the file's own name otherwise. */
export function attachmentTitle(a: Attachment): string {
  return a.label ?? (a.pasted ? "Pasted text" : a.name);
}

/**
 * The lines that end the message: every attachment's in-box path, with its note under it. The
 * word is "image(s)" when they all are and "file(s)" otherwise. Byte for byte the web's wording,
 * which the thread folds back into chips.
 */
export function attachmentsTail(items: { path: string; kind: AttachmentKind; note?: string }[]): string {
  if (!items.length) return "";
  const allImages = items.every((i) => i.kind === "image");
  const noun = allImages ? (items.length === 1 ? "image" : "images") : items.length === 1 ? "file" : "files";
  return `Attached ${noun} (open with the Read tool):\n${items.map((i) => `- ${i.path}${i.note ? `\n  ${i.note}` : ""}`).join("\n")}`;
}

/** What the agent is told under a pasted passage's path. */
export function attachmentNote(a: Attachment): string | undefined {
  if (a.note) return a.note;
  if (a.pasted) return `text pasted into the message, ${a.lines} ${a.lines === 1 ? "line" : "lines"}`;
  return undefined;
}

/** `20261118093000-2-pasted-1.json` → `pasted-1.json`: the name without the send stamp. */
export function attachmentDisplayName(path: string): string {
  const base = path.slice(path.lastIndexOf("/") + 1);
  return base.replace(/^\d{14}-\d+-/, "");
}

export const isImagePath = (p: string) => /\.(?:png|jpe?g|gif|webp)$/i.test(p);
export const isPdfPath = (p: string) => /\.pdf$/i.test(p);
export const isTextPath = (p: string) => TEXT_EXT.has(extOf(p));

/** The send stamp that prefixes every uploaded name: `20261202093000`. */
export function sendStamp(): string {
  return new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);
}

/**
 * The passage a single edit inserted, when it looks like a paste rather than typing: the text
 * grew by a contiguous block past the paste thresholds. Returns the block and the text without
 * it, so the composer can attach the block as a file and keep the rest.
 */
export function pastedBlock(prev: string, next: string): { block: string; rest: string } | null {
  if (next.length - prev.length < 2) return null;
  let head = 0;
  const max = Math.min(prev.length, next.length);
  while (head < max && prev.charCodeAt(head) === next.charCodeAt(head)) head++;
  let tail = 0;
  while (tail < max - head && prev.charCodeAt(prev.length - 1 - tail) === next.charCodeAt(next.length - 1 - tail)) tail++;
  const block = next.slice(head, next.length - tail);
  if (!block || block.length !== next.length - prev.length) return null;
  if (!isLongPaste(block)) return null;
  const rest = (next.slice(0, head) + next.slice(next.length - tail)).replace(/[ \t]+$/, "");
  return { block, rest };
}

/**
 * What the operator typed vs what was delivered (web: lib/you-message.ts). Splits a delivered
 * message back into the parts the composer showed: the words, the leading `/skill`, the `Files:`
 * chips and the uploaded attachments, so the bubble has the face the message had before it was sent.
 */
export interface YouMessage {
  body: string;
  skill: string | null;
  /** Workspace paths attached as chips (`Files: @a @b`). */
  files: string[];
  /** Uploaded attachments, as absolute in-box paths. */
  attachments: string[];
}

const ATTACHED_TAIL = /\n*Attached (?:images?|files?) \(open with the Read tool\):\n([\s\S]*)$/;
const REFERENCED_TAIL = /\n*Referenced files \(under \/workspace\): [^\n]*$/;
const FILES_TAIL = /(?:^|\n+)Files: ((?:@\S+ ?)+)$/;
const SKILL_HEAD = /^\/([a-z0-9][a-z0-9-]{0,49})(?:\s+([\s\S]*))?$/;

export function parseYouMessage(text: string): YouMessage {
  let attachments: string[] = [];
  let rest = text.replace(ATTACHED_TAIL, (_m, list: string) => {
    attachments = list
      .split("\n")
      .map((l) => l.match(/^- (\S+)/)?.[1])
      .filter((p): p is string => !!p);
    return "";
  });
  rest = rest.replace(REFERENCED_TAIL, "").trimEnd();
  let files: string[] = [];
  const f = rest.match(FILES_TAIL);
  if (f) {
    files = [...new Set(f[1].trim().split(/\s+/).map((p) => p.slice(1)).filter(Boolean))];
    rest = rest.slice(0, f.index).trimEnd();
  }
  rest = rest.trim();
  const s = rest.match(SKILL_HEAD);
  if (s) return { body: (s[2] ?? "").trim(), skill: s[1], files, attachments };
  return { body: rest, skill: null, files, attachments };
}
