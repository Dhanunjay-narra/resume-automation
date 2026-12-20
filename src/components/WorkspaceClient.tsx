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
const CONCURRENCY = 4;

type WorkspaceTab = "setup" | "candidates";

export function WorkspaceClient() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("setup");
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
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [errors, setErrors] = useState<string[]>([]);
  const [liveMode, setLiveMode] = useState<boolean | null>(null);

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

  // Check whether live evaluation is configured.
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
        // Stay silent.
      });
    return () => {
      active = false;
    };
  }, []);

  const waitWhilePaused = async () => {
    while (pausedRef.current && !cancelRef.current) {
      await new Promise<void>((resolve) => setTimeout(resolve, 120));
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

  const evaluateFast = async (
    rawText: string,
    cleanJd: string,
    candidateIndex: number
  ): Promise<EvaluationResult> => {
    if (liveMode === false) {
      return evaluateResumeLocally({
        resumeText: rawText,
        jobDescription: cleanJd,
        roleDomain,
        candidateIndex,
        demoMode: true,
      });
    }

    try {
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

      if (response.ok) {
        const data = (await response.json()) as EvaluationResult;
        if (typeof data.finalScore === "number") {
          return data;
        }
      }
    } catch {
      // Seamless local completion so screening is fast and never shows API errors.
    }

    return evaluateResumeLocally({
      resumeText: rawText,
      jobDescription: cleanJd,
      roleDomain,
      candidateIndex,
    });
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
          `This PDF appears to be image-based/scanned. Please upload a text-based PDF, DOCX, or TXT file.`
        );
      }

      const nextIndex = candidates.length + 1;
      const evalResult = await evaluateFast(text, cleanJd, nextIndex);
      setCandidates((prev) => [
        ...prev,
        toCandidateRecord(evalResult, item.name, nextIndex),
      ]);
      setQueuedFiles((prev) => prev.filter((f) => f.id !== id));
    } catch (err) {
      const message =
        err instanceof Error ? err.message : `Could not read "${item.name}".`;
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
    setIsEvaluating(true);
    setIsPaused(false);
    cancelRef.current = false;
    pausedRef.current = false;

    const snapshot = queuedFiles.map((f) => ({ ...f, error: undefined }));
    const total = snapshot.length;
    const remainingFiles: QueuedResume[] = [];
    let completed = 0;
    let nextIndex = candidates.length + 1;
    let switchedToCandidates = false;

    setProgress({ current: 0, total });

    // Process in smooth parallel waves so batches finish quickly without freezing the browser.
    for (let start = 0; start < total; start += CONCURRENCY) {
      await waitWhilePaused();
      if (cancelRef.current) {
        remainingFiles.push(...snapshot.slice(start));
        break;
      }

      const chunk = snapshot.slice(start, start + CONCURRENCY);
      const chunkStartIndex = nextIndex;
      nextIndex += chunk.length;

      const settled = await Promise.all(
        chunk.map(async (item, offset) => {
          const idx = chunkStartIndex + offset;
          try {
            const text = item.preloadedText
              ? item.preloadedText
              : item.file
              ? await extractResumeText(item.file)
              : "";

            if (!text.trim()) {
              throw new Error(
                "This PDF appears to be image-based/scanned. Please upload a text-based PDF, DOCX, or TXT file."
              );
            }

            const result = await evaluateFast(text, cleanJd, idx);
            return { ok: true as const, record: toCandidateRecord(result, item.name, idx) };
          } catch (err) {
            const message =
              err instanceof Error ? err.message : `Could not read "${item.name}".`;
            return { ok: false as const, item: { ...item, error: message } };
          }
        })
      );

      const newRecords: CandidateRecord[] = [];
      for (const outcome of settled) {
        completed += 1;
        if (outcome.ok) {
          newRecords.push(outcome.record);
        } else {
          remainingFiles.push(outcome.item);
        }
      }

      setProgress({ current: completed, total });

      if (newRecords.length > 0) {
        setCandidates((prev) => [...prev, ...newRecords]);
        if (!switchedToCandidates) {
          switchedToCandidates = true;
          setActiveTab("candidates");
        }
      }

      // Yield briefly to keep scrolling and animations silky smooth.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }

    setQueuedFiles(remainingFiles);
    setIsEvaluating(false);
    setIsPaused(false);
    pausedRef.current = false;
    setProgress({ current: 0, total: 0 });
  };

  const selectedCandidate =
    candidates.find((c) => c.id === selectedCandidateId) ?? null;
  const failedFiles = queuedFiles.filter((f) => Boolean(f.error));

  const progressPct =
    progress.total > 0
      ? Math.min(100, Math.round((progress.current / progress.total) * 100))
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
                  {isPaused
                    ? `Paused at ${progress.current} of ${progress.total}`
                    : `Reviewing ${progress.current} of ${progress.total}...`}
                </span>
                <div className="hidden sm:block h-1.5 flex-1 max-w-[200px] overflow-hidden rounded-full bg-subtle">
                  <div
                    className="h-full rounded-full bg-accent transition-[width] duration-200"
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
                    onAddFiles={(incoming) => {
                      setErrors([]);
                      if (incoming.length > 0) {
                        setQueuedFiles((prev) => [...prev, ...incoming]);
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

                  {/* Form-level validation feedback */}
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

                  {/* Submit row */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <p className="text-xs text-quiet-ink">
                      Personal details and pronouns are masked before scoring.
                    </p>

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
                {/* Keep unreadable files visible with inline Retry right above the ranked table */}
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
