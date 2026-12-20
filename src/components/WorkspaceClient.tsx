"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  FileText,
  Loader2,
  Pause,
  Play,
  RotateCw,
  Users,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { CandidateDrawer } from "@/components/CandidateDrawer";
import { CandidateList } from "@/components/CandidateList";
import { ResumeDropzone } from "@/components/ResumeDropzone";
import { extractResumeText } from "@/lib/fileParser";
import { evaluateResumeLocally } from "@/lib/localScorer";
import { MAX_JD_CHARS, sanitizeText, truncateText } from "@/lib/sanitize";
import {
  ROLE_DOMAINS,
  type CandidateRecord,
  type CandidateStatus,
  type EvaluationResult,
  type QueuedResume,
} from "@/lib/types";

const STORAGE_KEY_CANDIDATES = "resume_review_candidates_v1";
const STORAGE_KEY_JD = "resume_review_jd_v1";
const STORAGE_KEY_ROLE = "resume_review_role_v1";

type WorkspaceTab = "setup" | "candidates";
type ReviewMode = "gemini" | "fast";

interface ApiErrorShape {
  error?: string;
  code?: string;
  retryAfterMs?: number;
}

class EvaluationApiError extends Error {
  code?: string;
  status: number;
  retryAfterMs?: number;

  constructor(
    message: string,
    status: number,
    code?: string,
    retryAfterMs?: number
  ) {
    super(message);
    this.name = "EvaluationApiError";
    this.status = status;
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

export function WorkspaceClient() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("setup");
  const [reviewMode, setReviewMode] = useState<ReviewMode>("gemini");
  const [jobDescription, setJobDescription] = useState("");
  const [roleDomain, setRoleDomain] = useState(ROLE_DOMAINS[0].value);
  const [queuedFiles, setQueuedFiles] = useState<QueuedResume[]>([]);
  const [candidates, setCandidates] = useState<CandidateRecord[]>([]);
  const [selectedCandidateId, setSelectedCandidateId] = useState<string | null>(
    null
  );
  const [isEvaluating, setIsEvaluating] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [progress, setProgress] = useState({
    current: 0,
    total: 0,
    label: "",
  });
  const [notice, setNotice] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [liveMode, setLiveMode] = useState<boolean | null>(null);
  const [usedDemoMode, setUsedDemoMode] = useState(false);

  const cancelRef = useRef(false);
  const pausedRef = useRef(false);

  // Start fresh on every open/refresh and clear any previously cached localStorage entries.
  useEffect(() => {
    try {
      localStorage.removeItem(STORAGE_KEY_CANDIDATES);
      localStorage.removeItem(STORAGE_KEY_JD);
      localStorage.removeItem(STORAGE_KEY_ROLE);
    } catch {
      // Ignore storage access errors in restricted browsers.
    }
  }, []);

  // Check whether live Gemini evaluation is configured.
  useEffect(() => {
    let active = true;
    fetch("/api/evaluate")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { liveMode?: boolean } | null) => {
        if (active && data && typeof data.liveMode === "boolean") {
          setLiveMode(data.liveMode);
        }
      })
      .catch(() => {
        // Leave unknown quietly.
      });
    return () => {
      active = false;
    };
  }, []);

  const sleepCancelable = async (ms: number) => {
    const step = 150;
    let elapsed = 0;
    while (elapsed < ms) {
      if (cancelRef.current) return;
      await new Promise<void>((resolve) =>
        setTimeout(resolve, Math.min(step, ms - elapsed))
      );
      elapsed += step;
    }
  };

  const waitWhilePaused = async () => {
    while (pausedRef.current && !cancelRef.current) {
      await new Promise<void>((resolve) => setTimeout(resolve, 150));
    }
  };

  const waitWithCountdown = async (ms: number, prefix: string, cur: number, total: number) => {
    let remainingSec = Math.max(1, Math.ceil(ms / 1000));
    while (remainingSec > 0 && !cancelRef.current) {
      await waitWhilePaused();
      if (cancelRef.current) return;
      setProgress({
        current: cur,
        total,
        label: `${prefix} (${remainingSec}s)...`,
      });
      await sleepCancelable(1000);
      remainingSec -= 1;
    }
  };

  const handleTogglePause = () => {
    pausedRef.current = !pausedRef.current;
    setIsPaused(pausedRef.current);
  };

  const handleUpdateStatus = useCallback(
    (id: string, status: CandidateStatus) => {
      setCandidates((prev) =>
        prev.map((item) => (item.id === id ? { ...item, status } : item))
      );
    },
    []
  );

  const handleClearAll = useCallback(() => {
    setCandidates([]);
    setSelectedCandidateId(null);
    setUsedDemoMode(false);
    setErrors([]);
    setNotice(null);
    setActiveTab("setup");
  }, []);

  const toCandidateRecord = (
    evalResult: EvaluationResult,
    fileName: string,
    candidateIndex: number
  ): CandidateRecord => ({
    ...evalResult,
    id: `${Date.now()}-${candidateIndex}-${Math.random().toString(36).slice(2, 7)}`,
    fileName,
    roleDomain,
    status: "none",
    evaluatedAt: new Date().toISOString(),
  });

  const callGeminiApi = async (
    rawText: string,
    cleanJd: string,
    candidateIndex: number
  ): Promise<EvaluationResult> => {
    const response = await fetch("/api/evaluate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        resumeText: rawText,
        jobDescription: cleanJd,
        roleDomain,
        candidateIndex,
      }),
    });

    const data = (await response.json().catch(() => ({}))) as
      | (EvaluationResult & ApiErrorShape)
      | ApiErrorShape;

    if (!response.ok || ("error" in data && !("finalScore" in data))) {
      const errData = data as ApiErrorShape;
      throw new EvaluationApiError(
        errData.error || "Review could not be completed right now.",
        response.status,
        errData.code,
        errData.retryAfterMs
      );
    }

    return data as EvaluationResult;
  };

  const handleRetryFile = async (id: string) => {
    const item = queuedFiles.find((f) => f.id === id);
    if (!item || isEvaluating || retryingId) return;

    const cleanJd = truncateText(sanitizeText(jobDescription), MAX_JD_CHARS);
    if (cleanJd.length < 20) {
      setErrors(["Please enter role details before retrying."]);
      return;
    }

    setErrors([]);
    setRetryingId(id);

    try {
      const text = item.preloadedText
        ? item.preloadedText
        : item.file
        ? await extractResumeText(item.file)
        : "";

      if (!text.trim()) {
        throw new Error(
          `No readable text found in "${item.name}". Please upload a text-based PDF, DOCX, or TXT file.`
        );
      }

      const nextIndex = candidates.length + 1;
      const evalResult =
        reviewMode === "fast" || liveMode === false
          ? evaluateResumeLocally({
              resumeText: text,
              jobDescription: cleanJd,
              roleDomain,
              candidateIndex: nextIndex,
              demoMode: liveMode === false,
            })
          : await callGeminiApi(text, cleanJd, nextIndex);

      if (evalResult.demoMode) setUsedDemoMode(true);

      const newRecord = toCandidateRecord(evalResult, item.name, nextIndex);
      setCandidates((prev) => [...prev, newRecord]);
      setQueuedFiles((prev) => prev.filter((f) => f.id !== id));
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Something went wrong while reviewing this file. Click Retry to try again.";
      setQueuedFiles((prev) =>
        prev.map((f) => (f.id === id ? { ...f, error: message } : f))
      );
    } finally {
      setRetryingId(null);
    }
  };

  const handleReview = async () => {
    const cleanJd = truncateText(sanitizeText(jobDescription), MAX_JD_CHARS);
    if (cleanJd.length < 20) {
      setErrors(["Please enter role details before starting the review."]);
      return;
    }
    if (queuedFiles.length === 0) {
      setErrors(["Add at least one resume (PDF, DOCX, or TXT) to review."]);
      return;
    }

    setErrors([]);
    setNotice(null);
    setIsEvaluating(true);
    setIsPaused(false);
    cancelRef.current = false;
    pausedRef.current = false;

    const snapshot = queuedFiles.map((f) => ({ ...f, error: undefined }));
    const total = snapshot.length;
    const remainingFiles: QueuedResume[] = [];
    let nextIndex = candidates.length + 1;
    let switchedToCandidates = false;
    let quotaExhausted = false;
    let localFallbackCount = 0;
    let adaptiveDelayMs = 2000;
    const useLocalOnly = reviewMode === "fast" || liveMode === false;

    for (let i = 0; i < total; i++) {
      await waitWhilePaused();
      if (cancelRef.current) {
        remainingFiles.push(...snapshot.slice(i));
        break;
      }

      const item = snapshot[i];
      setProgress({
        current: i + 1,
        total,
        label: `Reviewing ${i + 1} of ${total}...`,
      });

      // 1. Parse file lazily one-by-one (flat RAM even for 100+ PDFs).
      let extractedText = "";
      try {
        extractedText = item.preloadedText
          ? item.preloadedText
          : item.file
          ? await extractResumeText(item.file)
          : "";

        if (!extractedText.trim()) {
          throw new Error(
            `No readable text found in "${item.name}". Please upload a text-based PDF, DOCX, or TXT file.`
          );
        }
      } catch (parseErr) {
        const message =
          parseErr instanceof Error
            ? parseErr.message
            : `Could not read "${item.name}".`;
        remainingFiles.push({ ...item, error: message });
        // Yield briefly so the UI stays fluid when skipping unreadable files.
        await sleepCancelable(0);
        continue;
      }

      // 2. Evaluate — fast local mode OR live Gemini with adaptive cooldown & zero-crash fallback.
      let result: EvaluationResult | null = null;

      if (useLocalOnly || quotaExhausted) {
        result = evaluateResumeLocally({
          resumeText: extractedText,
          jobDescription: cleanJd,
          roleDomain,
          candidateIndex: nextIndex,
          demoMode: liveMode === false,
          fallbackReason: quotaExhausted
            ? "Scored locally after reaching today's Gemini quota."
            : undefined,
        });
        if (result.demoMode) setUsedDemoMode(true);
        if (quotaExhausted) localFallbackCount += 1;
        // Let the browser paint smoothly every item during 100-resume fast runs.
        await new Promise<void>((resolve) => setTimeout(resolve, 16));
      } else {
        try {
          result = await callGeminiApi(extractedText, cleanJd, nextIndex);
          if (result.demoMode) setUsedDemoMode(true);
          // Gently relax adaptive delay back toward 2s after healthy responses.
          adaptiveDelayMs = Math.max(2000, adaptiveDelayMs - 250);
        } catch (err) {
          const apiErr = err instanceof EvaluationApiError ? err : null;

          if (apiErr?.code === "INVALID_KEY") {
            setErrors([apiErr.message]);
            remainingFiles.push(...snapshot.slice(i));
            break;
          }

          if (apiErr?.code === "QUOTA_EXCEEDED") {
            quotaExhausted = true;
            result = evaluateResumeLocally({
              resumeText: extractedText,
              jobDescription: cleanJd,
              roleDomain,
              candidateIndex: nextIndex,
              fallbackReason:
                "Scored locally after reaching today's Gemini quota.",
            });
            localFallbackCount += 1;
          } else if (apiErr?.code === "RATE_LIMIT" || apiErr?.status === 429) {
            // Respect Retry-After / retryDelay, slow queue adaptively, and retry once cleanly.
            const waitMs = Math.min(apiErr.retryAfterMs ?? 12000, 25000);
            adaptiveDelayMs = Math.min(5500, adaptiveDelayMs + 1000);
            await waitWithCountdown(
              waitMs,
              "Cooling down for API limit",
              i + 1,
              total
            );
            if (cancelRef.current) {
              remainingFiles.push(...snapshot.slice(i));
              break;
            }
            try {
              result = await callGeminiApi(extractedText, cleanJd, nextIndex);
            } catch {
              // Keep the batch moving smoothly with honest local fallback.
              result = evaluateResumeLocally({
                resumeText: extractedText,
                jobDescription: cleanJd,
                roleDomain,
                candidateIndex: nextIndex,
                fallbackReason:
                  "Scored locally because the API rate limit stayed active.",
              });
              localFallbackCount += 1;
            }
          } else {
            // Transient timeout/503/parse failure — fall back smoothly so 100-resume runs never stall.
            result = evaluateResumeLocally({
              resumeText: extractedText,
              jobDescription: cleanJd,
              roleDomain,
              candidateIndex: nextIndex,
              fallbackReason:
                "Scored locally after a temporary Gemini response issue.",
            });
            localFallbackCount += 1;
          }
        }
      }

      if (result) {
        const record = toCandidateRecord(result, item.name, nextIndex);
        nextIndex += 1;
        setCandidates((prev) => [...prev, record]);
        if (!switchedToCandidates) {
          switchedToCandidates = true;
          setActiveTab("candidates");
        }
      }

      // Adaptive pacing between sequential Gemini calls.
      if (!useLocalOnly && !quotaExhausted && i < total - 1 && !cancelRef.current) {
        await sleepCancelable(adaptiveDelayMs);
      }
    }

    if (localFallbackCount > 0) {
      setNotice(
        `${localFallbackCount} ${
          localFallbackCount === 1 ? "resume was" : "resumes were"
        } scored locally to keep the batch smooth after API limits. All results are ranked together.`
      );
    }

    setQueuedFiles(remainingFiles);
    setIsEvaluating(false);
    setIsPaused(false);
    pausedRef.current = false;
    setProgress({ current: 0, total: 0, label: "" });
  };

  const selectedCandidate =
    candidates.find((c) => c.id === selectedCandidateId) ?? null;
  const failedFiles = queuedFiles.filter((f) => Boolean(f.error));

  const demoBannerLabel =
    liveMode === false
      ? "Demo mode — add GEMINI_API_KEY for live review"
      : usedDemoMode
      ? "Live key ready — clear earlier demo results to re-run"
      : null;

  const progressPct =
    progress.total > 0
      ? Math.round((progress.current / progress.total) * 100)
      : 0;

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <main className="mx-auto max-w-4xl px-4 py-10 sm:px-8 sm:py-14 space-y-7">
        {/* Centered editorial header */}
        <header className="flex flex-col items-center text-center gap-2">
          <h1 className="font-serif text-3xl sm:text-[34px] font-medium tracking-tight text-ink">
            Resume Automation
          </h1>
          <p className="text-sm text-muted">
            Calm, blind screening against your job description.
          </p>

          {demoBannerLabel && (
            <span className="mt-1 inline-flex items-center rounded-full border border-amber-border bg-amber-soft px-3 py-1 text-[11px] font-medium text-amber-ink">
              {demoBannerLabel}
            </span>
          )}
        </header>

        {/* Framed editorial workspace card */}
        <motion.section
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, ease: "easeOut" }}
          className="rounded-2xl border border-hairline bg-surface overflow-hidden"
        >
          {/* Warm espresso top tab strip */}
          <div className="flex items-end justify-between gap-2 bg-espresso px-3 pt-2.5 sm:px-5">
            <div className="flex items-end gap-1">
              <button
                type="button"
                onClick={() => setActiveTab("setup")}
                className={[
                  "inline-flex items-center gap-2 rounded-t-xl px-4 py-2.5 text-xs font-medium transition-colors",
                  activeTab === "setup"
                    ? "bg-surface text-ink"
                    : "text-espresso-text/85 hover:bg-espresso-hover/70 hover:text-espresso-text",
                ].join(" ")}
              >
                <FileText className="h-3.5 w-3.5" strokeWidth={1.85} />
                <span>Role &amp; Resumes</span>
                {queuedFiles.length > 0 && (
                  <span
                    className={[
                      "rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums leading-none",
                      activeTab === "setup"
                        ? "bg-subtle text-ink"
                        : "bg-espresso-hover text-espresso-text",
                    ].join(" ")}
                  >
                    {queuedFiles.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("candidates")}
                className={[
                  "inline-flex items-center gap-2 rounded-t-xl px-4 py-2.5 text-xs font-medium transition-colors",
                  activeTab === "candidates"
                    ? "bg-surface text-ink"
                    : "text-espresso-text/85 hover:bg-espresso-hover/70 hover:text-espresso-text",
                ].join(" ")}
              >
                <Users className="h-3.5 w-3.5" strokeWidth={1.85} />
                <span>Candidates</span>
                <span
                  className={[
                    "rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums leading-none",
                    activeTab === "candidates"
                      ? "bg-subtle text-ink"
                      : "bg-espresso-hover text-espresso-text",
                  ].join(" ")}
                >
                  {candidates.length}
                </span>
              </button>
            </div>

            <span className="hidden sm:inline-flex items-center pb-2.5 pr-1 text-[11px] text-espresso-muted">
              {roleDomain}
            </span>
          </div>

          {/* Slim live batch progress bar visible across both tabs */}
          {isEvaluating && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline bg-canvas/70 px-5 py-2.5 sm:px-7">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
                <span className="truncate text-xs font-medium text-ink tabular-nums">
                  {isPaused ? `Paused at ${progress.current} of ${progress.total}` : progress.label}
                </span>
                <div className="hidden sm:block h-1.5 flex-1 max-w-[200px] overflow-hidden rounded-full bg-subtle">
                  <div
                    className="h-full rounded-full bg-accent transition-[width] duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <span className="text-[11px] tabular-nums text-muted">
                  {progressPct}%
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={handleTogglePause}
                  className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-surface px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-subtle transition-colors"
                >
                  {isPaused ? (
                    <Play className="h-3 w-3" strokeWidth={2} />
                  ) : (
                    <Pause className="h-3 w-3" strokeWidth={2} />
                  )}
                  {isPaused ? "Resume" : "Pause"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    cancelRef.current = true;
                    pausedRef.current = false;
                    setIsPaused(false);
                  }}
                  className="rounded-lg px-2 py-1 text-[11px] text-muted hover:text-coral-ink hover:bg-coral transition-colors"
                >
                  Stop
                </button>
              </div>
            </div>
          )}

          {/* Soft batch notice (e.g., duplicates skipped or local fallback info) */}
          {notice && !isEvaluating && (
            <div className="flex items-center justify-between gap-3 border-b border-amber-border/70 bg-amber-soft/70 px-5 py-2.5 text-xs text-amber-ink sm:px-7">
              <span>{notice}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                aria-label="Dismiss notice"
                className="rounded p-0.5 hover:bg-amber-border/40"
              >
                <X className="h-3.5 w-3.5" strokeWidth={2} />
              </button>
            </div>
          )}

          {/* Tab content */}
          <AnimatePresence mode="wait" initial={false}>
            {activeTab === "setup" ? (
              <motion.div
                key="tab-setup"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.14 }}
              >
                {/* Role details block */}
                <div className="p-5 sm:p-7 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="jd-input"
                      className="text-sm font-medium text-ink"
                    >
                      Enter role details
                    </label>

                    <select
                      aria-label="Role domain"
                      value={roleDomain}
                      onChange={(e) => setRoleDomain(e.target.value)}
                      disabled={isEvaluating}
                      className="rounded-lg border border-hairline bg-canvas px-3 py-1.5 text-xs font-medium text-ink focus:border-[#CBB8A2] focus:outline-none disabled:opacity-60"
                    >
                      {ROLE_DOMAINS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <textarea
                    id="jd-input"
                    value={jobDescription}
                    onChange={(e) => setJobDescription(e.target.value)}
                    disabled={isEvaluating}
                    placeholder="Role summary, key responsibilities, required skills, and preferred background..."
                    rows={6}
                    className="w-full resize-y rounded-xl border border-hairline/70 bg-canvas/35 px-4 py-3 text-sm leading-relaxed text-ink placeholder:text-quiet-ink focus:border-[#CBB8A2] focus:bg-surface focus:outline-none transition-colors disabled:opacity-60"
                  />
                </div>

                <div className="border-t border-hairline" />

                {/* Upload block */}
                <div className="p-5 sm:p-7 space-y-4">
                  <ResumeDropzone
                    files={queuedFiles}
                    retryingId={retryingId}
                    onAddFiles={(incoming, skippedDuplicates) => {
                      setErrors([]);
                      if (incoming.length > 0) {
                        setQueuedFiles((prev) => [...prev, ...incoming]);
                      }
                      if (skippedDuplicates > 0) {
                        setNotice(
                          `Skipped ${skippedDuplicates} duplicate ${
                            skippedDuplicates === 1 ? "file" : "files"
                          }.`
                        );
                      }
                    }}
                    onRemoveFile={(id) =>
                      setQueuedFiles((prev) =>
                        prev.filter((item) => item.id !== id)
                      )
                    }
                    onClearPending={() =>
                      setQueuedFiles((prev) => prev.filter((item) => item.error))
                    }
                    onRetryFile={handleRetryFile}
                    onRejectedFiles={(msg) => setErrors([msg])}
                    disabled={isEvaluating || Boolean(retryingId)}
                  />

                  {/* Form-level feedback */}
                  {errors.length > 0 && (
                    <div className="flex items-start gap-2.5 rounded-xl border border-coral-border bg-coral px-3.5 py-2.5 text-xs text-coral-ink">
                      <AlertCircle
                        className="mt-0.5 h-3.5 w-3.5 shrink-0"
                        strokeWidth={2}
                      />
                      <div className="space-y-1">
                        {errors.map((err, idx) => (
                          <p key={idx}>{err}</p>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Mode selector + submit row */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="inline-flex items-center rounded-lg border border-hairline bg-canvas p-0.5 text-[11px]">
                      <button
                        type="button"
                        disabled={isEvaluating}
                        onClick={() => setReviewMode("gemini")}
                        className={[
                          "rounded-md px-2.5 py-1 font-medium transition-colors",
                          reviewMode === "gemini"
                            ? "bg-surface text-ink"
                            : "text-muted hover:text-ink",
                        ].join(" ")}
                        title="Live Gemini evaluation with auto-pacing and local quota backup"
                      >
                        Gemini AI
                      </button>
                      <button
                        type="button"
                        disabled={isEvaluating}
                        onClick={() => setReviewMode("fast")}
                        className={[
                          "rounded-md px-2.5 py-1 font-medium transition-colors",
                          reviewMode === "fast"
                            ? "bg-surface text-ink"
                            : "text-muted hover:text-ink",
                        ].join(" ")}
                        title="Instant local screening for 100+ resumes with zero API limits"
                      >
                        Fast bulk
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={handleReview}
                      disabled={
                        isEvaluating ||
                        Boolean(retryingId) ||
                        queuedFiles.length === 0 ||
                        jobDescription.trim().length < 20
                      }
                      className="rounded-lg bg-accent px-4 py-2 text-xs font-medium tracking-wide text-surface hover:bg-accent-hover disabled:cursor-not-allowed disabled:bg-hairline disabled:text-quiet-ink transition-colors"
                    >
                      {queuedFiles.length > 1
                        ? `Review ${queuedFiles.length} resumes`
                        : "Review resumes"}
                    </button>
                  </div>
                </div>
              </motion.div>
            ) : (
              <motion.div
                key="tab-candidates"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.14 }}
              >
                {/* Keep unreadable/failed files visible with inline Retry right above the ranked table */}
                {failedFiles.length > 0 && (
                  <div className="max-h-44 space-y-2 overflow-y-auto border-b border-hairline bg-coral/25 px-5 py-3.5 sm:px-7">
                    {failedFiles.map((item) => {
                      const isRetrying = retryingId === item.id;
                      return (
                        <div
                          key={item.id}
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
                            <button
                              type="button"
                              disabled={isEvaluating || isRetrying}
                              onClick={() => handleRetryFile(item.id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-coral-border bg-surface px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-canvas disabled:opacity-50 transition-colors"
                            >
                              {isRetrying ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <RotateCw className="h-3 w-3" strokeWidth={2} />
                              )}
                              {isRetrying ? "Retrying" : "Retry"}
                            </button>
                            {!isRetrying && (
                              <button
                                type="button"
                                onClick={() =>
                                  setQueuedFiles((prev) =>
                                    prev.filter((f) => f.id !== item.id)
                                  )
                                }
                                aria-label={`Remove ${item.name}`}
                                className="rounded-lg p-1 text-coral-ink/80 hover:text-coral-ink hover:bg-coral-border/40 transition-colors"
                              >
                                <X className="h-3.5 w-3.5" strokeWidth={2} />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <CandidateList
                  candidates={candidates}
                  selectedId={selectedCandidateId}
                  onSelect={(candidate) => setSelectedCandidateId(candidate.id)}
                  onUpdateStatus={handleUpdateStatus}
                  onClearAll={handleClearAll}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </motion.section>

        {/* Quiet footer note */}
        <p className="text-center text-xs text-quiet-ink">
          {candidates.length > 0
            ? "Export CSV before refreshing to keep your results."
            : "Personal details and pronouns are masked before scoring."}
        </p>
      </main>

      {/* Reading pane drawer */}
      <CandidateDrawer
        candidate={selectedCandidate}
        onClose={() => setSelectedCandidateId(null)}
        onUpdateStatus={handleUpdateStatus}
      />
    </div>
  );
}
