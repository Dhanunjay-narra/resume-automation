import { maskResumePII } from "@/lib/pii";
import { MAX_JD_CHARS, MAX_RESUME_CHARS, sanitizeText, truncateText } from "@/lib/sanitize";
import type { EvaluationResult } from "@/lib/types";

const KNOWN_SKILLS = [
  "TypeScript",
  "JavaScript",
  "React",
  "Next.js",
  "Vue",
  "Angular",
  "Svelte",
  "Node.js",
  "Express",
  "NestJS",
  "Python",
  "Django",
  "FastAPI",
  "Flask",
  "Java",
  "Spring Boot",
  "Kotlin",
  "Swift",
  "Go",
  "Rust",
  "C++",
  "C#",
  ".NET",
  "PHP",
  "Laravel",
  "Ruby",
  "Rails",
  "SQL",
  "PostgreSQL",
  "MySQL",
  "MongoDB",
  "Redis",
  "Elasticsearch",
  "Supabase",
  "Firebase",
  "GraphQL",
  "REST APIs",
  "gRPC",
  "HTML",
  "CSS",
  "Tailwind CSS",
  "Sass",
  "Bootstrap",
  "Docker",
  "Kubernetes",
  "AWS",
  "Azure",
  "GCP",
  "Vercel",
  "Netlify",
  "CI/CD",
  "Git",
  "GitHub Actions",
  "Jest",
  "Vitest",
  "Playwright",
  "Cypress",
  "Selenium",
  "Terraform",
  "Linux",
  "Nginx",
  "Microservices",
  "Figma",
  "Sketch",
  "Adobe XD",
  "Photoshop",
  "Illustrator",
  "Canva",
  "User Research",
  "Wireframing",
  "Prototyping",
  "Design Systems",
  "Accessibility",
  "Tableau",
  "Power BI",
  "Looker",
  "Excel",
  "Google Sheets",
  "Pandas",
  "NumPy",
  "Scikit-learn",
  "Spark",
  "Airflow",
  "dbt",
  "Snowflake",
  "BigQuery",
  "ETL",
  "Data Visualization",
  "Machine Learning",
  "Deep Learning",
  "NLP",
  "TensorFlow",
  "PyTorch",
  "Statistics",
  "A/B Testing",
  "SEO",
  "SEM",
  "Google Analytics",
  "Content Strategy",
  "Copywriting",
  "Social Media",
  "Email Marketing",
  "Paid Media",
  "HubSpot",
  "Salesforce",
  "CRM",
  "Lead Generation",
  "Agile",
  "Scrum",
  "Jira",
  "Confluence",
  "Notion",
  "Product Management",
  "Project Management",
  "Stakeholder Management",
  "Budgeting",
  "Forecasting",
  "Financial Modeling",
  "Accounting",
  "QuickBooks",
  "SAP",
  "Compliance",
  "Auditing",
  "Recruitment",
  "Talent Acquisition",
  "HRIS",
  "Onboarding",
  "Customer Success",
  "Communication",
  "Leadership",
  "Mentoring",
];

const STOP_WORDS = new Set([
  "with", "that", "this", "from", "have", "will", "your", "their", "about",
  "into", "across", "within", "through", "should", "would", "could", "using",
  "build", "built", "work", "working", "team", "teams", "role", "years", "year",
  "experience", "strong", "skills", "skill", "ability", "preferred", "required",
  "requirements", "responsibilities", "looking", "seeking", "hiring", "plus",
  "nice", "good", "great", "excellent", "knowledge", "understanding", "including",
  "related", "degree", "bachelor", "master", "must", "need", "help", "make",
  "ensure", "support", "manage", "develop", "design", "create", "maintain",
]);

export function clampScore(value: unknown): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(1, Math.round(num * 100) / 100));
}

export function formatCandidateLabel(index: number): string {
  const safe = Number.isFinite(index) && index >= 1 ? Math.floor(index) : 1;
  return `Candidate ${String(safe).padStart(2, "0")}`;
}

function skillAppears(textLower: string, skill: string): boolean {
  const escaped = skill.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern =
    /^[a-z0-9]/i.test(skill) && /[a-z0-9]$/i.test(skill)
      ? new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, "i")
      : new RegExp(escaped, "i");
  return pattern.test(textLower);
}

function estimateYears(text: string): number {
  const explicitMatch = text.match(/\b(\d{1,2})\+?\s*(?:years?|yrs?)\b/i);
  if (explicitMatch) {
    const parsed = Number(explicitMatch[1]);
    if (Number.isFinite(parsed) && parsed <= 40) return parsed;
  }
  const rangeMatches = [
    ...text.matchAll(/\b(20\d{2}|199\d)\s*[-]\s*(20\d{2}|present|current)\b/gi),
  ];
  if (rangeMatches.length > 0) {
    const currentYear = new Date().getFullYear();
    let earliest = currentYear;
    for (const match of rangeMatches) {
      const start = Number(match[1]);
      if (start < earliest) earliest = start;
    }
    return Math.max(0, Math.min(30, currentYear - earliest));
  }
  return 0;
}

function extractFallbackTerms(jobDescription: string): string[] {
  const tokens = jobDescription
    .toLowerCase()
    .replace(/[^a-z0-9+#.\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w) && !/^\d+$/.test(w));

  const counts = new Map<string, number>();
  for (const token of tokens) {
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }

  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([word]) => word.charAt(0).toUpperCase() + word.slice(1));
}

export function evaluateResumeLocally(params: {
  resumeText: string;
  jobDescription: string;
  roleDomain: string;
  candidateIndex: number;
  demoMode?: boolean;
  fallbackReason?: string;
}): EvaluationResult {
  const cleanResume = truncateText(sanitizeText(params.resumeText), MAX_RESUME_CHARS);
  const cleanJd = truncateText(sanitizeText(params.jobDescription), MAX_JD_CHARS);
  const candidateLabel = formatCandidateLabel(params.candidateIndex);
  const { sanitizedText, flags: piiFlags } = maskResumePII(cleanResume);

  const jdLower = cleanJd.toLowerCase();
  const resumeLower = sanitizedText.toLowerCase();

  const knownMatches = KNOWN_SKILLS.filter((skill) => skillAppears(jdLower, skill));
  const targetSkills =
    knownMatches.length >= 2
      ? knownMatches
      : Array.from(new Set([...knownMatches, ...extractFallbackTerms(cleanJd)]));

  const finalTargetSkills =
    targetSkills.length > 0
      ? targetSkills
      : ["Communication", "Problem Solving", "Collaboration", "Analysis"];

  const matchedSkills = finalTargetSkills.filter((skill) =>
    skillAppears(resumeLower, skill)
  );
  const missingSkills = finalTargetSkills.filter(
    (skill) => !skillAppears(resumeLower, skill)
  );

  // 1. Skills score
  const skillsRatio =
    finalTargetSkills.length > 0
      ? matchedSkills.length / finalTargetSkills.length
      : 0.5;
  const skillsScore = clampScore(0.18 + skillsRatio * 0.8);

  // 2. Education score
  const hasMastersOrPhd =
    /\b(master'?s|m\.s\.?|m\.sc\.?|m\.tech|mba|ph\.?d\.?|doctorate)\b/i.test(
      sanitizedText
    );
  const hasBachelors =
    /\b(bachelor'?s|b\.s\.?|b\.sc\.?|b\.a\.?|b\.tech|b\.e\.?|b\.com|bba|degree|university|college|diploma)\b/i.test(
      sanitizedText
    );
  const relevantField =
    /\b(computer science|software engineering|information technology|information systems|data science|engineering|mathematics|statistics|business|finance|economics|marketing|design)\b/i.test(
      sanitizedText
    );
  const roleIsTech = /engineering|data|software/i.test(params.roleDomain);
  const techField =
    /\b(computer science|software engineering|information technology|information systems|data science|engineering|mathematics|statistics)\b/i.test(
      sanitizedText
    );

  let educationScore = 0.45;
  if (hasMastersOrPhd) {
    educationScore = roleIsTech ? (techField ? 0.92 : 0.76) : 0.9;
  } else if (hasBachelors) {
    educationScore = roleIsTech
      ? techField
        ? 0.84
        : 0.62
      : relevantField
      ? 0.82
      : 0.7;
  }
  educationScore = clampScore(educationScore);

  // 3. Experience score
  const resumeYears = estimateYears(sanitizedText);
  const jdYears = estimateYears(cleanJd) || 3;
  const hasQuantifiedImpact =
    /\b\d+%|\$\d+|\bcut\b|\breduced\b|\bincreased\b|\bimproved\b|\bbuilt\b|\bdesigned\b|\bled\b|\blaunched\b|\bgrew\b|\bdelivered\b/i.test(
      sanitizedText
    );
  const yearsRatio = Math.min(1, resumeYears / Math.max(1, jdYears));
  const experienceScore = clampScore(
    0.22 +
      yearsRatio * 0.54 +
      (hasQuantifiedImpact ? 0.16 : 0) +
      (skillsRatio >= 0.5 ? 0.06 : 0)
  );

  const finalScore = Math.round(
    ((educationScore + skillsScore + experienceScore) / 3) * 100
  );

  const positiveHighlights: string[] = [];
  if (matchedSkills.length > 0) {
    positiveHighlights.push(
      `Direct overlap in ${matchedSkills.slice(0, 4).join(", ")}`
    );
  }
  if (resumeYears >= jdYears) {
    positiveHighlights.push(
      `Brings roughly ${resumeYears} years of relevant timeline experience`
    );
  }
  if (hasQuantifiedImpact) {
    positiveHighlights.push(
      "Includes concrete project outcomes and action-driven bullets"
    );
  }
  if (positiveHighlights.length === 0) {
    positiveHighlights.push("Clear structure and readable background summary");
  }

  const negativeHighlights: string[] = [];
  if (missingSkills.length > 0) {
    negativeHighlights.push(
      `No clear mention of ${missingSkills.slice(0, 4).join(", ")}`
    );
  }
  if (resumeYears > 0 && resumeYears < jdYears) {
    negativeHighlights.push(
      `Appears to have ~${resumeYears} years vs. ~${jdYears}+ requested`
    );
  }
  if (roleIsTech && hasBachelors && !techField) {
    negativeHighlights.push(
      "Academic background appears adjacent rather than directly in CS/Engineering"
    );
  }
  if (negativeHighlights.length === 0) {
    negativeHighlights.push("Confirm depth of hands-on ownership during interview");
  }

  const tierText =
    finalScore >= 75
      ? "Strong overall alignment with the role"
      : finalScore >= 50
      ? "Partial alignment with several transferable strengths"
      : "Limited overlap with the core requirements of this role";

  const summary = `${tierText}. Matched ${matchedSkills.length} of ${
    finalTargetSkills.length
  } detected role requirements${
    resumeYears > 0 ? ` with approximately ${resumeYears} years of experience` : ""
  }.`;

  return {
    candidateLabel,
    educationScore,
    skillsScore,
    experienceScore,
    finalScore,
    matchedSkills: matchedSkills.slice(0, 12),
    missingSkills: missingSkills.slice(0, 10),
    positiveHighlights: positiveHighlights.slice(0, 4),
    negativeHighlights: negativeHighlights.slice(0, 4),
    biasFlags: piiFlags,
    summary,
    demoMode: Boolean(params.demoMode),
    scoredBy: "local",
    fallbackReason: params.fallbackReason,
  };
}
