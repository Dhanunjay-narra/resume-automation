"use client";

import React, { useEffect } from "react";
import { Check, FileText, RotateCcw, ShieldCheck, X } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { DonutChart } from "@/components/DonutChart";
import { getMatchTier, type CandidateRecord, type CandidateStatus } from "@/lib/types";

interface CandidateDrawerProps {
  candidate: CandidateRecord | null;
  onClose: () => void;
  onUpdateStatus: (id: string, status: CandidateStatus) => void;
}

function ScoreBar({ label, score }: { label: string; score: number }) {
  const pct = Math.round(score * 100);
  const barColor =
    pct >= 75 ? "bg-sage-bar" : pct >= 50 ? "bg-[#A88255]" : "bg-coral-bar";

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-ink">{label}</span>
        <span className="tabular-nums text-muted">{pct}%</span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-subtle">
        <motion.div
          initial={{ width: 0 }}
          animate={{ width: `${pct}%` }}
          transition={{ duration: 0.45, ease: "easeOut" }}
          className={`h-full rounded-full ${barColor}`}
        />
      </div>
    </div>
  );
}

export function CandidateDrawer({
  candidate,
  onClose,
  onUpdateStatus,
}: CandidateDrawerProps) {
  useEffect(() => {
    if (!candidate) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [candidate, onClose]);

  const tier = candidate ? getMatchTier(candidate.finalScore) : null;

  return (
    <AnimatePresence>
      {candidate && tier && (
        <>
          {/* Calm backdrop */}
          <motion.div
            key="drawer-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            className="fixed inset-0 z-40 bg-ink/20 backdrop-blur-[1px]"
          />

          {/* Slide-over reading pane */}
          <motion.aside
            key="drawer-panel"
            role="dialog"
            aria-modal="true"
            aria-label={`${candidate.candidateLabel} review`}
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", stiffness: 360, damping: 36 }}
            className="fixed inset-y-0 right-0 z-50 flex w-full max-w-lg flex-col border-l border-hairline bg-surface"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-4 border-b border-hairline px-6 py-5">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-serif text-xl font-medium tracking-tight text-ink">
                    {candidate.candidateLabel}
                  </h3>
                  <span
                    className={[
                      "inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium",
                      tier.tone === "strong"
                        ? "bg-sage text-sage-ink"
                        : tier.tone === "moderate"
                        ? "bg-amber-soft text-amber-ink"
                        : "bg-coral text-coral-ink",
                    ].join(" ")}
                  >
                    {tier.label}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 text-xs text-muted">
                  <FileText className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                  <span className="truncate max-w-[260px]">
                    {candidate.fileName}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <span className="text-2xl font-semibold tabular-nums tracking-tight text-ink">
                  {candidate.finalScore}%
                </span>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close review pane"
                  className="rounded-lg p-1.5 text-muted hover:bg-subtle hover:text-ink transition-colors"
                >
                  <X className="h-4 w-4" strokeWidth={2} />
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto px-6 py-6 space-y-7">
              {/* Summary */}
              <div className="space-y-1.5">
                <h4 className="text-xs font-medium text-muted">Summary</h4>
                <p className="text-sm leading-relaxed text-ink">
                  {candidate.summary}
                </p>
              </div>

              {/* Dimension scores + Skill match pie */}
              <div className="grid gap-4 sm:grid-cols-[1fr_auto] items-center rounded-xl border border-hairline bg-canvas/60 p-4">
                <div className="space-y-4">
                  <ScoreBar label="Education" score={candidate.educationScore} />
                  <ScoreBar label="Skills" score={candidate.skillsScore} />
                  <ScoreBar label="Experience" score={candidate.experienceScore} />
                </div>

                {(() => {
                  const matched = candidate.matchedSkills.length;
                  const missing = candidate.missingSkills.length;
                  const total = matched + missing;
                  const pct =
                    total > 0 ? Math.round((matched / total) * 100) : candidate.finalScore;
                  return (
                    <div className="flex sm:flex-col items-center justify-center gap-2 border-t sm:border-t-0 sm:border-l border-hairline pt-4 sm:pt-0 sm:pl-4">
                      <DonutChart
                        size={82}
                        strokeWidth={9}
                        centerValue={`${pct}%`}
                        centerLabel="skills"
                        segments={[
                          { label: "Matched", value: matched, color: "#497A5A" },
                          { label: "Missing", value: missing, color: "#AD5C50" },
                        ]}
                      />
                      <span className="text-[11px] text-muted tabular-nums">
                        {matched} matched · {missing} missing
                      </span>
                    </div>
                  );
                })()}
              </div>

              {/* Matched skills */}
              <div className="space-y-2.5">
                <h4 className="text-xs font-medium text-muted">Matched skills</h4>
                {candidate.matchedSkills.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {candidate.matchedSkills.map((skill) => (
                      <span
                        key={skill}
                        className="inline-flex items-center rounded-lg border border-sage-border bg-sage px-2.5 py-1 text-xs font-medium text-sage-ink"
                      >
                        {skill}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-quiet-ink">
                    No direct skill matches detected.
                  </p>
                )}
              </div>

              {/* Missing skills */}
              <div className="space-y-2.5">
                <h4 className="text-xs font-medium text-muted">Missing</h4>
                {candidate.missingSkills.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {candidate.missingSkills.map((skill) => (
                      <span
                        key={skill}
                        className="inline-flex items-center rounded-lg border border-coral-border bg-coral px-2.5 py-1 text-xs font-medium text-coral-ink"
                      >
                        {skill}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-quiet-ink">
                    No major missing skills flagged.
                  </p>
                )}
              </div>

              {/* Highlights */}
              <div className="grid gap-5 sm:grid-cols-2">
                <div className="space-y-2">
                  <h4 className="text-xs font-medium text-muted">Strengths</h4>
                  <ul className="space-y-1.5 text-xs leading-relaxed text-ink">
                    {candidate.positiveHighlights.map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-sage-bar" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="space-y-2">
                  <h4 className="text-xs font-medium text-muted">
                    Gaps to explore
                  </h4>
                  <ul className="space-y-1.5 text-xs leading-relaxed text-ink">
                    {candidate.negativeHighlights.map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-coral-bar" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* Fairness check */}
              <div className="rounded-xl border border-hairline bg-canvas/80 p-4 space-y-2">
                <div className="flex items-center gap-2 text-xs font-medium text-ink">
                  <ShieldCheck
                    className="h-4 w-4 text-sage-ink"
                    strokeWidth={1.75}
                  />
                  <span>Fairness check</span>
                </div>
                {candidate.biasFlags.length > 0 ? (
                  <ul className="space-y-1 text-xs text-muted">
                    {candidate.biasFlags.map((flag, idx) => (
                      <li key={idx}>• {flag}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-muted">
                    Blind review active — no bias signals found.
                  </p>
                )}
              </div>
            </div>

            {/* Footer actions */}
            <div className="flex items-center justify-between gap-3 border-t border-hairline bg-canvas/40 px-6 py-4">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onUpdateStatus(candidate.id, "shortlisted")}
                  className={[
                    "inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors",
                    candidate.status === "shortlisted"
                      ? "border-sage-border bg-sage text-sage-ink"
                      : "border-hairline bg-surface text-ink hover:border-sage-border hover:bg-sage/70 hover:text-sage-ink",
                  ].join(" ")}
                >
                  <Check className="h-3.5 w-3.5" strokeWidth={2} />
                  Shortlist
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateStatus(candidate.id, "rejected")}
                  className={[
                    "inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors",
                    candidate.status === "rejected"
                      ? "border-coral-border bg-coral text-coral-ink"
                      : "border-hairline bg-surface text-ink hover:border-coral-border hover:bg-coral/70 hover:text-coral-ink",
                  ].join(" ")}
                >
                  <X className="h-3.5 w-3.5" strokeWidth={2} />
                  Reject
                </button>
              </div>

              {candidate.status !== "none" && (
                <button
                  type="button"
                  onClick={() => onUpdateStatus(candidate.id, "none")}
                  className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs text-muted hover:text-ink hover:bg-subtle transition-colors"
                >
                  <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Reset
                </button>
              )}
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
