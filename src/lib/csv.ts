import type { CandidateRecord } from "@/lib/types";

function escapeCsvCell(value: string | number): string {
  const raw = String(value ?? "");
  // Guard against spreadsheet formula injection when opened in Excel/Sheets.
  const str = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportCandidatesToCsv(candidates: CandidateRecord[]): void {
  const headers = [
    "Candidate",
    "File Name",
    "Role Domain",
    "Status",
    "Final Score (%)",
    "Education (%)",
    "Skills (%)",
    "Experience (%)",
    "Matched Skills",
    "Missing Skills",
    "Fairness Check Notes",
    "Summary",
  ];

  const rows = candidates.map((c) => [
    c.candidateLabel,
    c.fileName,
    c.roleDomain,
    c.status === "none" ? "unreviewed" : c.status,
    c.finalScore,
    Math.round(c.educationScore * 100),
    Math.round(c.skillsScore * 100),
    Math.round(c.experienceScore * 100),
    c.matchedSkills.join("; "),
    c.missingSkills.join("; "),
    c.biasFlags.length > 0
      ? c.biasFlags.join("; ")
      : "No bias signals found",
    c.summary,
  ]);

  const csvContent = [headers, ...rows]
    .map((row) => row.map(escapeCsvCell).join(","))
    .join("\r\n");

  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `resume-rankings-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
