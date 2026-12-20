"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Search,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { exportCandidatesToCsv } from "@/lib/csv";
import {
  getMatchTier,
  type CandidateRecord,
  type CandidateStatus,
} from "@/lib/types";

interface CandidateListProps {
  candidates: CandidateRecord[];
  selectedId: string | null;
  onSelect: (candidate: CandidateRecord) => void;
  onUpdateStatus: (id: string, status: CandidateStatus) => void;
  onClearAll: () => void;
}

type FilterTab = "all" | "shortlisted" | "rejected";
const PAGE_SIZE = 25;

function MiniBreakdown({
  education,
  skills,
  experience,
}: {
  education: number;
  skills: number;
  experience: number;
}) {
  const items = [
    { label: "Edu", value: Math.round(education * 100) },
    { label: "Skills", value: Math.round(skills * 100) },
    { label: "Exp", value: Math.round(experience * 100) },
  ];
  return (
    <div className="flex items-center gap-2.5 text-[11px] tabular-nums text-muted">
      {items.map((item) => (
        <div key={item.label} className="flex flex-col gap-0.5">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-quiet-ink">{item.label}</span>
            <span className="font-medium text-ink">{item.value}</span>
          </div>
          <div className="h-1 w-10 overflow-hidden rounded-full bg-subtle">
            <div
              className="h-full rounded-full bg-accent/80"
              style={{ width: `${item.value}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

export function CandidateList({
  candidates,
  selectedId,
  onSelect,
  onUpdateStatus,
  onClearAll,
}: CandidateListProps) {
  const [filter, setFilter] = useState<FilterTab>("all");
  const [minScore, setMinScore] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [page, setPage] = useState(1);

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
    const q = searchQuery.trim().toLowerCase();
    return [...candidates]
      .sort((a, b) => b.finalScore - a.finalScore)
      .filter((c) => {
        if (filter === "shortlisted" && c.status !== "shortlisted") return false;
        if (filter === "rejected" && c.status !== "rejected") return false;
        if (c.finalScore < minScore) return false;
        if (q) {
          const hay = [
            c.candidateLabel,
            c.fileName,
            c.summary,
            ...c.matchedSkills,
            ...c.missingSkills,
          ]
            .join(" ")
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
  }, [candidates, filter, minScore, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(ranked.length / PAGE_SIZE));

  // Reset page cleanly whenever filters or candidate list shrink.
  useEffect(() => {
    setPage((prev) => Math.min(prev, totalPages));
  }, [totalPages]);

  const paginated = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return ranked.slice(start, start + PAGE_SIZE);
  }, [ranked, page]);

  if (candidates.length === 0) {
    return (
      <div className="px-6 py-14 text-center space-y-1.5">
        <p className="font-serif text-lg text-ink">No candidates yet</p>
        <p className="text-xs text-muted">
          Enter role details and upload resumes to see your ranked shortlist here.
        </p>
      </div>
    );
  }

  const tabs: Array<{
    id: FilterTab;
    label: string;
    count: number;
    icon?: React.ReactNode;
  }> = [
    { id: "all", label: "All", count: counts.all },
    {
      id: "shortlisted",
      label: "Shortlisted",
      count: counts.shortlisted,
      icon: (
        <CheckCircle2 className="h-3.5 w-3.5 text-sage-ink" strokeWidth={1.9} />
      ),
    },
    {
      id: "rejected",
      label: "Rejected",
      count: counts.rejected,
      icon: (
        <XCircle className="h-3.5 w-3.5 text-coral-ink" strokeWidth={1.9} />
      ),
    },
  ];

  const startIdx = (page - 1) * PAGE_SIZE + 1;
  const endIdx = Math.min(page * PAGE_SIZE, ranked.length);

  return (
    <div>
      {/* Top summary row */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-5 sm:px-7">
        <div className="flex items-baseline gap-2.5">
          <span className="text-3xl font-semibold tracking-tight tabular-nums text-ink">
            {candidates.length}
          </span>
          <span className="font-serif text-lg text-muted">
            {candidates.length === 1 ? "Candidate" : "Candidates"}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => exportCandidatesToCsv(ranked)}
            disabled={ranked.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg bg-espresso px-3.5 py-2 text-xs font-medium tracking-wide text-espresso-text hover:bg-espresso-hover disabled:opacity-40 transition-colors"
          >
            <Download className="h-3.5 w-3.5" strokeWidth={1.85} />
            Export CSV
          </button>
          <button
            type="button"
            onClick={onClearAll}
            className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-canvas/70 px-3 py-2 text-xs text-muted hover:border-coral-border hover:bg-coral hover:text-coral-ink transition-colors"
            title="Clear all evaluated candidates"
          >
            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
            Clear
          </button>
        </div>
      </div>

      {/* Count-above-label status tabs + min score slider */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-y border-hairline bg-canvas/45 px-5 sm:px-7">
        <div className="flex items-stretch gap-1">
          {tabs.map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setFilter(tab.id);
                  setPage(1);
                }}
                className={[
                  "relative flex flex-col items-start px-3.5 py-3 text-left transition-colors sm:px-4",
                  active ? "text-ink" : "text-muted hover:text-ink",
                ].join(" ")}
              >
                <span className="flex items-center gap-1.5 text-sm font-semibold tabular-nums">
                  {tab.icon}
                  {tab.count}
                </span>
                <span className="mt-0.5 text-xs font-medium">{tab.label}</span>
                {active && (
                  <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-accent" />
                )}
              </button>
            );
          })}
        </div>

        <label className="flex items-center gap-2.5 py-2 text-xs text-muted">
          <span>Min score</span>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={minScore}
            onChange={(e) => {
              setMinScore(Number(e.target.value));
              setPage(1);
            }}
            className="calm-slider w-24 sm:w-28"
          />
          <span className="w-8 text-right font-medium text-ink tabular-nums">
            {minScore}%
          </span>
        </label>
      </div>

      {/* Minimal search bar */}
      <div className="border-b border-hairline bg-surface px-5 py-2.5 sm:px-7">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-quiet-ink"
            strokeWidth={1.85}
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setPage(1);
            }}
            placeholder="Search candidates, skills, or file names..."
            className="w-full rounded-lg border border-hairline/80 bg-canvas/40 py-1.5 pl-8 pr-8 text-xs text-ink placeholder:text-quiet-ink focus:border-[#CBB8A2] focus:bg-surface focus:outline-none transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setPage(1);
              }}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-quiet-ink hover:text-ink"
            >
              <X className="h-3.5 w-3.5" strokeWidth={2} />
            </button>
          )}
        </div>
      </div>

      {/* Desktop column headers */}
      {paginated.length > 0 && (
        <div className="hidden md:grid md:grid-cols-[minmax(0,1.8fr)_140px_170px_72px_96px] items-center gap-4 border-b border-hairline bg-surface px-7 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-quiet-ink">
          <span>Candidate</span>
          <span>Stage</span>
          <span>Breakdown</span>
          <span className="text-right">Score</span>
          <span className="text-right">Actions</span>
        </div>
      )}

      {/* Ranked rows (lightweight DOM for silky-smooth 100+ scrolling) */}
      {paginated.length === 0 ? (
        <div className="px-6 py-12 text-center text-sm text-muted">
          No candidates match this filter yet.
        </div>
      ) : (
        <ul className="divide-y divide-hairline">
          {paginated.map((candidate) => {
            const tier = getMatchTier(candidate.finalScore);
            const isSelected = selectedId === candidate.id;

            const tierStyles =
              tier.tone === "strong"
                ? "bg-sage text-sage-ink border-sage-border"
                : tier.tone === "moderate"
                ? "bg-amber-soft text-amber-ink border-amber-border"
                : "bg-coral text-coral-ink border-coral-border";

            return (
              <li
                key={candidate.id}
                className={[
                  "group grid grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,1.8fr)_140px_170px_72px_96px] items-center gap-3 md:gap-4 px-5 py-3.5 sm:px-7 transition-colors",
                  isSelected ? "bg-subtle/75" : "hover:bg-canvas/70",
                ].join(" ")}
              >
                {/* Candidate name + summary */}
                <button
                  type="button"
                  onClick={() => onSelect(candidate)}
                  className="min-w-0 text-left focus:outline-none"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-ink group-hover:text-accent transition-colors">
                      {candidate.candidateLabel}
                    </span>
                    {candidate.scoredBy === "local" && (
                      <span
                        title={
                          candidate.fallbackReason ||
                          "Scored using fast local blind evaluation"
                        }
                        className="inline-flex items-center rounded-md border border-hairline bg-subtle/80 px-1.5 py-0.5 text-[10px] font-medium text-muted"
                      >
                        Local
                      </span>
                    )}
                    <span
                      className={`inline-flex md:hidden items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${tierStyles}`}
                    >
                      {tier.label}
                    </span>
                    {candidate.status === "shortlisted" && (
                      <span className="inline-flex md:hidden items-center rounded-full border border-sage-border bg-sage px-2 py-0.5 text-[11px] font-medium text-sage-ink">
                        Shortlisted
                      </span>
                    )}
                    {candidate.status === "rejected" && (
                      <span className="inline-flex md:hidden items-center rounded-full border border-coral-border bg-coral px-2 py-0.5 text-[11px] font-medium text-coral-ink">
                        Rejected
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-xs text-muted">
                    {candidate.summary}
                  </p>
                </button>

                {/* Stage pill (desktop) */}
                <div className="hidden md:flex items-center">
                  {candidate.status === "shortlisted" ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-sage-border bg-sage px-2.5 py-0.5 text-[11px] font-medium text-sage-ink">
                      <Check className="h-3 w-3" strokeWidth={2.25} />
                      Shortlisted
                    </span>
                  ) : candidate.status === "rejected" ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-coral-border bg-coral px-2.5 py-0.5 text-[11px] font-medium text-coral-ink">
                      <X className="h-3 w-3" strokeWidth={2.25} />
                      Rejected
                    </span>
                  ) : (
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${tierStyles}`}
                    >
                      {tier.label}
                    </span>
                  )}
                </div>

                {/* Mini breakdown (desktop) */}
                <div className="hidden md:block">
                  <MiniBreakdown
                    education={candidate.educationScore}
                    skills={candidate.skillsScore}
                    experience={candidate.experienceScore}
                  />
                </div>

                {/* Score */}
                <div className="hidden md:block text-right">
                  <span className="text-sm font-semibold tabular-nums text-ink">
                    {candidate.finalScore}%
                  </span>
                </div>

                {/* Actions */}
                <div className="flex shrink-0 items-center justify-end gap-1">
                  <span className="mr-1.5 text-sm font-semibold tabular-nums text-ink md:hidden">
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
                      "flex h-7 w-7 items-center justify-center rounded-lg border transition-colors",
                      candidate.status === "shortlisted"
                        ? "border-sage-border bg-sage text-sage-ink"
                        : "border-transparent text-muted hover:border-sage-border hover:bg-sage/70 hover:text-sage-ink",
                    ].join(" ")}
                  >
                    <Check className="h-3.5 w-3.5" strokeWidth={2.2} />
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
                      candidate.status === "rejected" ? "Undo reject" : "Reject"
                    }
                    className={[
                      "flex h-7 w-7 items-center justify-center rounded-lg border transition-colors",
                      candidate.status === "rejected"
                        ? "border-coral-border bg-coral text-coral-ink"
                        : "border-transparent text-muted hover:border-coral-border hover:bg-coral/70 hover:text-coral-ink",
                    ].join(" ")}
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={2.2} />
                  </button>

                  <button
                    type="button"
                    onClick={() => onSelect(candidate)}
                    aria-label={`Open details for ${candidate.candidateLabel}`}
                    className="flex h-7 w-5 items-center justify-center text-quiet-ink group-hover:text-ink transition-colors"
                  >
                    <ChevronRight className="h-4 w-4" strokeWidth={1.75} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* Clean pagination footer for large 25–100+ batches */}
      {totalPages > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline bg-canvas/40 px-5 py-3 text-xs text-muted sm:px-7">
          <span className="tabular-nums">
            Showing {startIdx}–{endIdx} of {ranked.length}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-surface px-2.5 py-1 font-medium text-ink hover:bg-subtle disabled:opacity-40 transition-colors"
            >
              <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.9} />
              Prev
            </button>
            <span className="px-2 tabular-nums text-ink">
              {page} / {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-surface px-2.5 py-1 font-medium text-ink hover:bg-subtle disabled:opacity-40 transition-colors"
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.9} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
