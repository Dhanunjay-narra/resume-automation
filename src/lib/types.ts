export type CandidateStatus = "none" | "shortlisted" | "rejected";

export interface RoleOption {
  value: string;
  label: string;
}

export const ROLE_DOMAINS: RoleOption[] = [
  { value: "Software Engineering", label: "Software Engineering" },
  { value: "Product & Design", label: "Product & Design" },
  { value: "Data & Analytics", label: "Data & Analytics" },
  { value: "Marketing & Growth", label: "Marketing & Growth" },
  { value: "Operations & Finance", label: "Operations & Finance" },
  { value: "General", label: "General / Other" },
];

export interface EvaluationResult {
  candidateLabel: string;
  educationScore: number; // 0.0 to 1.0
  skillsScore: number; // 0.0 to 1.0
  experienceScore: number; // 0.0 to 1.0
  finalScore: number; // 0 to 100
  matchedSkills: string[];
  missingSkills: string[];
  positiveHighlights: string[];
  negativeHighlights: string[];
  biasFlags: string[];
  summary: string;
  demoMode?: boolean;
  scoredBy?: "gemini" | "local";
  fallbackReason?: string;
}

export interface CandidateRecord extends EvaluationResult {
  id: string;
  fileName: string;
  roleDomain: string;
  status: CandidateStatus;
  evaluatedAt: string;
}

export interface QueuedResume {
  id: string;
  name: string;
  size: number;
  ext: "pdf" | "docx" | "txt";
  file?: File;
  preloadedText?: string;
  error?: string;
}

export function getMatchTier(score: number): {
  label: string;
  tone: "strong" | "moderate" | "low";
} {
  if (score >= 75) {
    return { label: "Strong match", tone: "strong" };
  }
  if (score >= 50) {
    return { label: "Worth a look", tone: "moderate" };
  }
  return { label: "Missing key needs", tone: "low" };
}
