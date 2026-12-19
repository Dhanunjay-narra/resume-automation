export const MAX_RESUME_CHARS = 12000;
export const MAX_JD_CHARS = 6000;

/**
 * Removes null bytes, control chars, invisible Unicode marks, private-use icon
 * glyphs (common in Canva/PDF exports), and emojis while preserving readable text.
 */
export function sanitizeText(input: string): string {
  if (!input) return "";

  let text = input
    // Normalize line endings first
    .replace(/\r\n?/g, "\n")
    // Replace common typographic punctuation with plain ASCII equivalents
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g, " ")
    // Replace decorative bullet symbols with clean hyphen markers
    .replace(/[\u2022\u2023\u2043\u2219\u25AA\u25AB\u25B8\u25B9\u25CF\u25CB\u25E6\u204C\u204D]/g, "- ")
    // Strip null bytes and ASCII control characters (preserve \n and \t)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, "")
    // Strip soft hyphens, zero-width, bidi controls, BOM, replacement chars
    .replace(/[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\uFFFD]/g, "")
    // Strip Private Use Area glyphs (icon fonts inside Canva / LaTeX PDFs)
    .replace(/[\uE000-\uF8FF]/g, "")
    // Strip box drawing / geometric / dingbat symbols
    .replace(/[\u2500-\u27BF]/g, " ");

  // Strip emojis and pictographs safely using Unicode property escapes
  try {
    text = text.replace(/\p{Extended_Pictographic}/gu, "");
  } catch {
    // Fallback for older runtimes without Unicode property escapes
    text = text.replace(/[\uD83C-\uDBFF][\uDC00-\uDFFF]/g, "");
  }

  // Strip lone UTF-16 surrogates that can break JSON serialization
  text = text.replace(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
    ""
  );

  // Clean tabs, trailing spaces, and excessive blank lines
  text = text
    .replace(/\t+/g, " ")
    .replace(/[ ]{2,}/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return text;
}

/**
 * Truncates text cleanly on a word/line boundary to avoid token overflow.
 */
export function truncateText(input: string, maxChars: number): string {
  if (input.length <= maxChars) return input;
  const slice = input.slice(0, maxChars);
  const lastNewline = slice.lastIndexOf("\n");
  if (lastNewline > maxChars * 0.8) {
    return slice.slice(0, lastNewline).trim();
  }
  const lastSpace = slice.lastIndexOf(" ");
  if (lastSpace > maxChars * 0.8) {
    return slice.slice(0, lastSpace).trim();
  }
  return slice.trim();
}

/**
 * Counts alphanumeric characters to detect image-only/scanned PDFs.
 */
export function countReadableChars(input: string): number {
  const matches = input.match(/[A-Za-z0-9]/g);
  return matches ? matches.length : 0;
}
