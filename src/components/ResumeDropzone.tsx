"use client";

import React, { useRef, useState } from "react";
import { AlertCircle, FileText, Loader2, RotateCw, Upload, X } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { getFileExtension } from "@/lib/fileParser";
import type { QueuedResume } from "@/lib/types";

interface ResumeDropzoneProps {
  files: QueuedResume[];
  retryingId?: string | null;
  onAddFiles: (files: QueuedResume[]) => void;
  onRemoveFile: (id: string) => void;
  onRetryFile?: (id: string) => void;
  onRejectedFiles: (message: string) => void;
  disabled?: boolean;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ResumeDropzone({
  files,
  retryingId = null,
  onAddFiles,
  onRemoveFile,
  onRetryFile,
  onRejectedFiles,
  disabled = false,
}: ResumeDropzoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleIncoming = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || disabled) return;

    const accepted: QueuedResume[] = [];
    const rejected: string[] = [];

    for (let i = 0; i < fileList.length; i++) {
      const file = fileList[i];
      const ext = getFileExtension(file.name);
      if (!ext) {
        rejected.push(file.name);
        continue;
      }
      const duplicate = files.some(
        (existing) => existing.name === file.name && existing.size === file.size
      );
      if (duplicate) continue;

      accepted.push({
        id: `${file.name}-${file.size}-${Date.now()}-${i}`,
        name: file.name,
        size: file.size,
        ext,
        file,
      });
    }

    if (rejected.length > 0) {
      onRejectedFiles(
        `Skipped unsupported ${rejected.length === 1 ? "file" : "files"} (${rejected.join(
          ", "
        )}). Please upload PDF, DOCX, or TXT.`
      );
    }

    if (accepted.length > 0) {
      onAddFiles(accepted);
    }
  };

  const pendingFiles = files.filter((f) => !f.error);
  const failedFiles = files.filter((f) => Boolean(f.error));

  return (
    <div className="space-y-3">
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        onClick={() => {
          if (!disabled) inputRef.current?.click();
        }}
        onKeyDown={(e) => {
          if (!disabled && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setIsDragging(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          setIsDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          handleIncoming(e.dataTransfer.files);
        }}
        className={[
          "rounded-xl border border-dashed px-5 py-6 text-center transition-colors select-none",
          disabled
            ? "cursor-not-allowed opacity-60 border-hairline bg-canvas/50"
            : "cursor-pointer",
          isDragging
            ? "border-accent bg-subtle/80"
            : "border-hairline hover:border-[#CBB8A2] bg-canvas/60",
        ].join(" ")}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
          className="hidden"
          disabled={disabled}
          onChange={(e) => {
            handleIncoming(e.target.files);
            e.target.value = "";
          }}
        />
        <div className="flex flex-col items-center gap-1.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-surface border border-hairline text-muted">
            <Upload className="h-4 w-4" strokeWidth={1.75} />
          </div>
          <p className="text-sm font-medium text-ink">
            Drop resumes here (PDF, DOCX, TXT)
          </p>
          <p className="text-xs text-muted">
            or click to browse — files are read privately in your browser
          </p>
        </div>
      </div>

      {/* Healthy queued files */}
      <AnimatePresence initial={false}>
        {pendingFiles.length > 0 && (
          <motion.ul
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="flex flex-wrap gap-2 overflow-hidden pt-0.5"
          >
            {pendingFiles.map((item) => (
              <motion.li
                key={item.id}
                layout
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.96 }}
                transition={{ duration: 0.16 }}
                className="inline-flex max-w-full items-center gap-2 rounded-lg border border-hairline bg-subtle/70 px-2.5 py-1.5 text-xs text-ink"
              >
                <FileText
                  className="h-3.5 w-3.5 shrink-0 text-muted"
                  strokeWidth={1.75}
                />
                <span className="truncate max-w-[180px] sm:max-w-[240px]">
                  {item.name}
                </span>
                <span className="text-quiet-ink shrink-0">
                  {formatFileSize(item.size)}
                </span>
                {!disabled && (
                  <button
                    type="button"
                    onClick={() => onRemoveFile(item.id)}
                    aria-label={`Remove ${item.name}`}
                    className="rounded p-0.5 text-muted hover:text-ink hover:bg-hairline/70 transition-colors"
                  >
                    <X className="h-3 w-3" strokeWidth={2} />
                  </button>
                )}
              </motion.li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>

      {/* Per-file errors with individual Retry buttons */}
      <AnimatePresence initial={false}>
        {failedFiles.length > 0 && (
          <motion.ul
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="space-y-2 overflow-hidden pt-0.5"
          >
            {failedFiles.map((item) => {
              const isRetrying = retryingId === item.id;
              return (
                <motion.li
                  key={item.id}
                  layout
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.16 }}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-coral-border bg-coral/70 px-3 py-2 text-xs text-coral-ink"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-2">
                    <AlertCircle
                      className="mt-0.5 h-3.5 w-3.5 shrink-0"
                      strokeWidth={2}
                    />
                    <div className="min-w-0">
                      <p className="truncate font-medium">{item.name}</p>
                      <p className="text-[11px] leading-snug text-coral-ink/90">
                        {item.error}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {onRetryFile && (
                      <button
                        type="button"
                        disabled={disabled || isRetrying}
                        onClick={() => onRetryFile(item.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-coral-border bg-surface px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-canvas disabled:opacity-50 transition-colors"
                      >
                        {isRetrying ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <RotateCw className="h-3 w-3" strokeWidth={2} />
                        )}
                        {isRetrying ? "Retrying" : "Retry"}
                      </button>
                    )}
                    {!disabled && !isRetrying && (
                      <button
                        type="button"
                        onClick={() => onRemoveFile(item.id)}
                        aria-label={`Remove ${item.name}`}
                        className="rounded-lg p-1 text-coral-ink/80 hover:text-coral-ink hover:bg-coral-border/40 transition-colors"
                      >
                        <X className="h-3.5 w-3.5" strokeWidth={2} />
                      </button>
                    )}
                  </div>
                </motion.li>
              );
            })}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}
