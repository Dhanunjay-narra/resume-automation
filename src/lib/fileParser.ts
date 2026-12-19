"use client";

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
      reject(new Error(`Could not read ${file.name}.`));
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
  const result = await extractRawText({ arrayBuffer });
  return result.value ?? "";
}

async function readPdfFile(file: File): Promise<string> {
  const pdfjsLib = await import("pdfjs-dist");
  const version = pdfjsLib.version || "4.10.38";
  pdfjsLib.GlobalWorkerOptions.workerSrc = `https://unpkg.com/pdfjs-dist@${version}/build/pdf.worker.min.mjs`;

  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
  const pdf = await loadingTask.promise;

  const pages: string[] = [];
  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();
    const lines = content.items
      .map((item) => {
        if ("str" in item && typeof item.str === "string") {
          return item.str;
        }
        return "";
      })
      .join(" ");
    pages.push(lines);
  }

  return pages.join("\n\n");
}

/**
 * Extracts plain text from PDF, DOCX, or TXT strictly inside the browser.
 */
export async function extractResumeText(file: File): Promise<string> {
  if (typeof window === "undefined") {
    throw new Error("Resume parsing runs in the browser only.");
  }

  const ext = getFileExtension(file.name);
  if (!ext) {
    throw new Error(
      `Unsupported file format for "${file.name}". Please use PDF, DOCX, or TXT.`
    );
  }

  let text = "";
  if (ext === "txt") {
    text = await readTxtFile(file);
  } else if (ext === "docx") {
    text = await readDocxFile(file);
  } else {
    text = await readPdfFile(file);
  }

  const cleaned = text.replace(/\u0000/g, "").trim();
  if (!cleaned) {
    throw new Error(
      `No readable text found in "${file.name}". If it is a scanned image PDF, please upload a text-based PDF, DOCX, or TXT.`
    );
  }
  return cleaned;
}
