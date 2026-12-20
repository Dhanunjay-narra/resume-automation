"use client";

import {
  countReadableChars,
  MAX_RESUME_CHARS,
  sanitizeText,
  truncateText,
} from "@/lib/sanitize";

const SCANNED_PDF_ERROR =
  "This PDF appears to be image-based/scanned. Please upload a text-based PDF, DOCX, or TXT file.";

export function getFileExtension(name: string): "pdf" | "docx" | "txt" | null {
  const lower = name.toLowerCase();
  if (lower.endsWith(".pdf")) return "pdf";
  if (lower.endsWith(".docx")) return "docx";
  if (lower.endsWith(".txt")) return "txt";
  return null;
}

function readTxtFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === "string" ? reader.result : "");
    };
    reader.onerror = () => {
      reject(new Error(`Could not read "${file.name}".`));
    };
    reader.readAsText(file);
  });
}

async function readDocxFile(file: File): Promise<string> {
  const mammothModule = await import("mammoth/mammoth.browser.js");
  const extractRawText =
    mammothModule.extractRawText ?? mammothModule.default?.extractRawText;
  if (typeof extractRawText !== "function") {
    throw new Error("DOCX parser failed to load in this browser.");
  }
  const arrayBuffer = await file.arrayBuffer();
  try {
    const result = await extractRawText({ arrayBuffer });
    return result.value ?? "";
  } catch {
    throw new Error(
      `Could not read "${file.name}". Please make sure it is a valid, unprotected DOCX file.`
    );
  }
}

interface PdfTextChunk {
  str: string;
  x: number;
  y: number;
  hasEOL: boolean;
}

/**
 * Reconstructs readable lines from PDF text items so Canva / multi-column
 * resumes preserve logical reading order instead of collapsing into one line.
 */
function buildPdfPageText(items: unknown[]): string {
  const chunks: PdfTextChunk[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object" || !("str" in raw)) continue;
    const item = raw as {
      str?: unknown;
      transform?: unknown;
      hasEOL?: unknown;
    };
    if (typeof item.str !== "string" || !item.str.trim()) continue;

    const transform = Array.isArray(item.transform) ? item.transform : [];
    const x = typeof transform[4] === "number" ? transform[4] : 0;
    const y = typeof transform[5] === "number" ? transform[5] : 0;

    chunks.push({
      str: item.str,
      x,
      y,
      hasEOL: Boolean(item.hasEOL),
    });
  }

  if (chunks.length === 0) return "";

  // Group chunks that sit on roughly the same horizontal baseline (within 3pt).
  const rows: Array<{ y: number; items: PdfTextChunk[] }> = [];
  for (const chunk of chunks) {
    const existingRow = rows.find((row) => Math.abs(row.y - chunk.y) <= 3);
    if (existingRow) {
      existingRow.items.push(chunk);
    } else {
      rows.push({ y: chunk.y, items: [chunk] });
    }
  }

  // Sort top-to-bottom (higher Y first in PDF coordinates), then left-to-right.
  rows.sort((a, b) => b.y - a.y);

  const lines: string[] = [];
  for (const row of rows) {
    row.items.sort((a, b) => a.x - b.x);
    let line = "";
    let prevX: number | null = null;
    for (const part of row.items) {
      const piece = part.str.trim();
      if (!piece) continue;
      if (prevX !== null && part.x - prevX > 40) {
        line += "  |  ";
      } else if (line) {
        line += " ";
      }
      line += piece;
      prevX = part.x;
    }
    if (line.trim()) lines.push(line.trim());
  }

  return lines.join("\n");
}

async function readPdfFile(file: File): Promise<string> {
  const pdfjsLib = await import("pdfjs-dist");
  const version = pdfjsLib.version || "4.10.38";
  pdfjsLib.GlobalWorkerOptions.workerSrc = `https://unpkg.com/pdfjs-dist@${version}/build/pdf.worker.min.mjs`;

  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({
    data: arrayBuffer,
    useSystemFonts: true,
    stopAtErrors: false,
  });

  let pdf: Awaited<typeof loadingTask.promise> | null = null;
  try {
    pdf = await loadingTask.promise;

    const pages: string[] = [];
    const maxPages = Math.min(pdf.numPages, 15);
    for (let pageNum = 1; pageNum <= maxPages; pageNum++) {
      try {
        const page = await pdf.getPage(pageNum);
        const content = await page.getTextContent();
        const pageText = buildPdfPageText(content.items);
        if (pageText) {
          pages.push(pageText);
        }
        page.cleanup();
      } catch {
        // Skip an unreadable single page and keep extracting the rest.
      }
    }

    return pages.join("\n\n");
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    if (name === "PasswordException") {
      throw new Error(
        `"${file.name}" is password-protected. Please upload an unlocked PDF.`
      );
    }
    throw new Error(
      `Could not open "${file.name}". Please make sure it is a valid, uncorrupted PDF.`
    );
  } finally {
    // Always release PDF memory so bulk batches of 100+ files keep RAM flat.
    try {
      if (pdf) await pdf.destroy();
    } catch {
      // Ignore cleanup errors.
    }
    try {
      await loadingTask.destroy();
    } catch {
      // Ignore cleanup errors.
    }
  }
}

/**
 * Extracts, sanitizes, and caps plain text from PDF, DOCX, or TXT strictly inside the browser.
 */
export async function extractResumeText(file: File): Promise<string> {
  if (typeof window === "undefined") {
    throw new Error("Resume parsing runs in the browser only.");
  }

  const ext = getFileExtension(file.name);
  if (!ext) {
    throw new Error(
      `Unsupported format for "${file.name}". Please use PDF, DOCX, or TXT.`
    );
  }

  let rawText = "";
  if (ext === "txt") {
    rawText = await readTxtFile(file);
  } else if (ext === "docx") {
    rawText = await readDocxFile(file);
  } else {
    rawText = await readPdfFile(file);
  }

  const cleaned = truncateText(sanitizeText(rawText), MAX_RESUME_CHARS);
  const readableCount = countReadableChars(cleaned);

  if (ext === "pdf" && readableCount < 30) {
    throw new Error(SCANNED_PDF_ERROR);
  }

  if (readableCount < 15) {
    throw new Error(
      `No readable text found in "${file.name}". Please upload a text-based PDF, DOCX, or TXT file.`
    );
  }

  return cleaned;
}
