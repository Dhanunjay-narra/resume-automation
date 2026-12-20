"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, FileText, Loader2, RotateCw, Users, X } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { CandidateDrawer } from "@/components/CandidateDrawer";
import { CandidateList } from "@/components/CandidateList";
import { ResumeDropzone } from "@/components/ResumeDropzone";
import { extractResumeText } from "@/lib/fileParser";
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
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [progress, setProgress] = useState({ current: 0, total: 0, label: "" });
  const [errors, setErrors] = useState<string[]>([]);
  const [liveMode, setLiveMode] = useState<boolean | null>(null);
  const [usedDemoMode, setUsedDemoMode] = useState(false);

  const cancelRef = useRef(false);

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
    setActiveTab("setup");
  }, []);

  const evaluateSingleItem = async (
    item: QueuedResume,
    trimmedJd: string,
    candidateIndex: number
  ): Promise<CandidateRecord> => {
    const rawText = item.preloadedText
      ? item.preloadedText
      : item.file
      ? await extractResumeText(item.file)
      : "";

    if (!rawText.trim()) {
      throw new Error(
        `No readable text found in "${item.name}". Please upload a text-based PDF, DOCX, or TXT file.`
      );
    }

    const response = await fetch("/api/evaluate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        resumeText: rawText,
        jobDescription: trimmedJd,
        roleDomain,
        candidateIndex,
      }),
    });

    const data = (await response.json().catch(() => ({}))) as
      | (EvaluationResult & { error?: string })
      | { error?: string };

    if (!response.ok || ("error" in data && !("finalScore" in data))) {
      throw new Error(
        ("error" in data && data.error) ||
          "Review could not be completed right now. Click Retry to try again."
      );
    }

    const evalResult = data as EvaluationResult;
    if (evalResult.demoMode) {
      setUsedDemoMode(true);
    }

    return {
      ...evalResult,
      id: `${Date.now()}-${candidateIndex}-${Math.random().toString(36).slice(2, 7)}`,
      fileName: item.name,
      roleDomain,
      status: "none",
      evaluatedAt: new Date().toISOString(),
    };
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
      const newRecord = await evaluateSingleItem(
        item,
        cleanJd,
        candidates.length + 1
      );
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
    setIsEvaluating(true);
    cancelRef.current = false;

    const snapshot = queuedFiles.map((f) => ({ ...f, error: undefined }));
    const total = snapshot.length;
    const remainingFiles: QueuedResume[] = [];
    let nextIndex = candidates.length + 1;
    let addedCount = 0;

    for (let i = 0; i < total; i++) {
      if (cancelRef.current) {
        remainingFiles.push(...snapshot.slice(i));
        break;
      }

      const item = snapshot[i];
      setProgress({
        current: i + 1,
        total,
        label: `Reviewing resumes (${i + 1} of ${total})...`,
      });

      try {
        const newRecord = await evaluateSingleItem(item, cleanJd, nextIndex);
        nextIndex += 1;
        addedCount += 1;
        setCandidates((prev) => [...prev, newRecord]);
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : "Something went wrong reading this file. Click Retry to try again.";
        remainingFiles.push({ ...item, error: message });
      }

      // Pause 2s between sequential resume calls to stay comfortably within free-tier rate limits.
      if (i < total - 1 && !cancelRef.current) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            clearInterval(check);
            resolve();
          }, 2000);
          const check = setInterval(() => {
            if (cancelRef.current) {
              clearTimeout(timer);
              clearInterval(check);
              resolve();
            }
          }, 150);
        });
      }
    }

    setQueuedFiles(remainingFiles);
    setIsEvaluating(false);
    setProgress({ current: 0, total: 0, label: "" });

    if (addedCount > 0) {
      setActiveTab("candidates");
    }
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

          {/* Tab content */}
          <AnimatePresence mode="wait" initial={false}>
            {activeTab === "setup" ? (
              <motion.div
                key="tab-setup"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16 }}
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
                      setQueuedFiles((prev) => [...prev, ...incoming]);
                    }}
                    onRemoveFile={(id) =>
                      setQueuedFiles((prev) =>
                        prev.filter((item) => item.id !== id)
                      )
                    }
                    onRetryFile={handleRetryFile}
                    onRejectedFiles={(msg) => setErrors([msg])}
                    disabled={isEvaluating || Boolean(retryingId)}
                  />

                  {/* Form-level feedback */}
                  <AnimatePresence initial={false}>
                    {errors.length > 0 && (
                      <motion.div
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        className="flex items-start gap-2.5 rounded-xl border border-coral-border bg-coral px-3.5 py-2.5 text-xs text-coral-ink"
                      >
                        <AlertCircle
                          className="mt-0.5 h-3.5 w-3.5 shrink-0"
                          strokeWidth={2}
                        />
                        <div className="space-y-1">
                          {errors.map((err, idx) => (
                            <p key={idx}>{err}</p>
                          ))}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* Progress or submit row */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    {isEvaluating ? (
                      <div className="flex flex-1 flex-wrap items-center gap-3">
                        <div className="flex items-center gap-2 text-xs font-medium text-ink">
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-muted" />
                          <span>{progress.label || "Reviewing resumes..."}</span>
                        </div>
                        <div className="h-1.5 flex-1 min-w-[120px] max-w-[240px] overflow-hidden rounded-full bg-subtle">
                          <motion.div
                            animate={{
                              width:
                                progress.total > 0
                                  ? `${(progress.current / progress.total) * 100}%`
                                  : "15%",
                            }}
                            transition={{ duration: 0.25 }}
                            className="h-full rounded-full bg-accent"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            cancelRef.current = true;
                          }}
                          className="ml-auto text-xs text-muted hover:text-ink transition-colors"
                        >
                          Stop
                        </button>
                      </div>
                    ) : (
                      <>
                        <p className="text-xs text-quiet-ink">
                          Personal details and pronouns are masked before scoring.
                        </p>
                        <button
                          type="button"
                          onClick={handleReview}
                          disabled={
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
                      </>
                    )}
                  </div>
                </div>
              </motion.div>
            ) : (
              <motion.div
                key="tab-candidates"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16 }}
              >
                {/* Keep failed files visible with inline Retry right above the ranked table */}
                {failedFiles.length > 0 && (
                  <div className="space-y-2 border-b border-hairline bg-coral/25 px-5 py-3.5 sm:px-7">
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
            : "Reviewed candidates appear under Candidates ranked by match score."}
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
