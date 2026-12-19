"use client";

import React, { useMemo, useState } from "react";
import { Check, ChevronRight, Download, Trash2, X } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { exportCandidatesToCsv } from "@/lib/csv";
import { getMatchTier, type CandidateRecord, type CandidateStatus } from "@/lib/types";

interface CandidateListProps {
  candidates: CandidateRecord[];
  selectedId: string | null;
  onSelect: (candidate: CandidateRecord) => void;
  onUpdateStatus: (id: string, status: CandidateStatus) => void;
  onClearAll: () => void;
}

type FilterTab = "all" | "shortlisted" | "rejected";

export function CandidateList({
  candidates,
  selectedId,
  onSelect,
  onUpdateStatus,
  onClearAll,
}: CandidateListProps) {
  const [filter, setFilter] = useState<FilterTab>("all");
  const [minScore, setMinScore] = useState(0);

  const counts = useMemo(() => {
    let shortlisted = 0;
    let rejected = 0;
    for (const c of candidates) {
      if (c.status === "shortlisted") shortlisted++;
      if (c.status === "rejected") rejected++;
    }
    return { all: candidates.length, shortlisted, rejected };
  }, [candidates]);

  const ranked = useMemo(() => {
    return [...candidates]
      .sort((a, b) => b.finalScore - a.finalScore)
      .filter((c) => {
        if (filter === "shortlisted" && c.status !== "shortlisted") return false;
        if (filter === "rejected" && c.status !== "rejected") return false;
        if (c.finalScore < minScore) return false;
        return true;
      });
  }, [candidates, filter, minScore]);

  if (candidates.length === 0) {
    return null;
  }

  const tabs: Array<{ id: FilterTab; label: string; count: number }> = [
    { id: "all", label: "All", count: counts.all },
    { id: "shortlisted", label: "Shortlisted", count: counts.shortlisted },
    { id: "rejected", label: "Rejected", count: counts.rejected },
  ];

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, ease: "easeOut" }}
      className="space-y-4"
    >
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-ink">
            Ranked candidates
          </h2>
          <p className="text-xs text-muted mt-0.5">
            Sorted highest to lowest across education, skills, and experience
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => exportCandidatesToCsv(ranked)}
            disabled={ranked.length === 0}
            className="inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-subtle disabled:opacity-40 transition-colors"
          >
            <Download className="h-3.5 w-3.5 text-muted" strokeWidth={1.75} />
            Export CSV
          </button>
          <button
            type="button"
            onClick={onClearAll}
            className="inline-flex items-center gap-1.5 rounded-xl border border-transparent px-2.5 py-1.5 text-xs text-muted hover:text-coral-ink hover:bg-coral transition-colors"
            title="Clear all evaluated candidates"
          >
            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
            Clear
          </button>
        </div>
      </div>

      {/* Filters bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="inline-flex items-center rounded-xl border border-hairline bg-surface p-0.5">
          {tabs.map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={[
                  "rounded-[10px] px-3 py-1 text-xs font-medium transition-colors",
                  active
                    ? "bg-subtle text-ink"
                    : "text-muted hover:text-ink",
                ].join(" ")}
              >
                {tab.label}
                <span className="ml-1.5 text-quiet-ink tabular-nums">
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <label className="flex items-center gap-2.5 text-xs text-muted">
          <span>Min score</span>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={minScore}
            onChange={(e) => setMinScore(Number(e.target.value))}
            className="calm-slider w-24 sm:w-28"
          />
          <span className="w-8 text-right font-medium text-ink tabular-nums">
            {minScore}%
          </span>
        </label>
      </div>

      {/* Ranked inbox list */}
      <div className="rounded-2xl border border-hairline bg-surface overflow-hidden">
        {ranked.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-muted">
            No candidates match this filter yet.
          </div>
        ) : (
          <ul className="divide-y divide-hairline">
            <AnimatePresence initial={false}>
              {ranked.map((candidate) => {
                const tier = getMatchTier(candidate.finalScore);
                const isSelected = selectedId === candidate.id;

                const tierStyles =
                  tier.tone === "strong"
                    ? "bg-sage text-sage-ink"
                    : tier.tone === "moderate"
                    ? "bg-amber-soft text-amber-ink"
                    : "bg-coral text-coral-ink";

                return (
                  <motion.li
                    key={candidate.id}
                    layout
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.18 }}
                    className={[
                      "group flex items-center gap-3 px-4 py-3.5 sm:px-5 transition-colors",
                      isSelected ? "bg-subtle/80" : "hover:bg-canvas",
                    ].join(" ")}
                  >
                    <button
                      type="button"
                      onClick={() => onSelect(candidate)}
                      className="min-w-0 flex-1 text-left focus:outline-none"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-ink">
                          {candidate.candidateLabel}
                        </span>
                        <span
                          className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${tierStyles}`}
                        >
                          {tier.label}
                        </span>
                        {candidate.status === "shortlisted" && (
                          <span className="inline-flex items-center rounded-full border border-sage-border bg-sage px-2 py-0.5 text-[11px] font-medium text-sage-ink">
                            Shortlisted
                          </span>
                        )}
                        {candidate.status === "rejected" && (
                          <span className="inline-flex items-center rounded-full border border-coral-border bg-coral px-2 py-0.5 text-[11px] font-medium text-coral-ink">
                            Rejected
                          </span>
                        )}
                      </div>
                      <p className="mt-1 truncate text-xs text-muted">
                        {candidate.summary}
                      </p>
                    </button>

                    <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
                      <span className="mr-1 text-sm font-semibold tabular-nums text-ink">
                        {candidate.finalScore}%
                      </span>

                      <button
                        type="button"
                        onClick={() =>
                          onUpdateStatus(
                            candidate.id,
                            candidate.status === "shortlisted"
                              ? "none"
                              : "shortlisted"
                          )
                        }
                        aria-label={`Shortlist ${candidate.candidateLabel}`}
                        title={
                          candidate.status === "shortlisted"
                            ? "Remove from shortlist"
                            : "Shortlist"
                        }
                        className={[
                          "flex h-8 w-8 items-center justify-center rounded-lg border transition-colors",
                          candidate.status === "shortlisted"
                            ? "border-sage-border bg-sage text-sage-ink"
                            : "border-transparent text-muted hover:border-sage-border hover:bg-sage/60 hover:text-sage-ink",
                        ].join(" ")}
                      >
                        <Check className="h-4 w-4" strokeWidth={2} />
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          onUpdateStatus(
                            candidate.id,
                            candidate.status === "rejected" ? "none" : "rejected"
                          )
                        }
                        aria-label={`Reject ${candidate.candidateLabel}`}
                        title={
                          candidate.status === "rejected"
                            ? "Undo reject"
                            : "Reject"
                        }
                        className={[
                          "flex h-8 w-8 items-center justify-center rounded-lg border transition-colors",
                          candidate.status === "rejected"
                            ? "border-coral-border bg-coral text-coral-ink"
                            : "border-transparent text-muted hover:border-coral-border hover:bg-coral/60 hover:text-coral-ink",
                        ].join(" ")}
                      >
                        <X className="h-4 w-4" strokeWidth={2} />
                      </button>

                      <button
                        type="button"
                        onClick={() => onSelect(candidate)}
                        aria-label={`Open details for ${candidate.candidateLabel}`}
                        className="flex h-8 w-6 items-center justify-center text-quiet-ink group-hover:text-ink transition-colors"
                      >
                        <ChevronRight className="h-4 w-4" strokeWidth={1.75} />
                      </button>
                    </div>
                  </motion.li>
                );
              })}
            </AnimatePresence>
          </ul>
        )}
      </div>
    </motion.section>
  );
}
