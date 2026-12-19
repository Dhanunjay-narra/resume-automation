import { NextRequest, NextResponse } from "next/server";
import { maskResumePII } from "@/lib/pii";
import type { EvaluationResult } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 10;
export const dynamic = "force-dynamic";

interface EvaluateRequestBody {
  resumeText?: unknown;
  jobDescription?: unknown;
  roleDomain?: unknown;
  candidateIndex?: unknown;
}

interface GeminiStructuredOutput {
  educationScore: number;
  skillsScore: number;
  experienceScore: number;
  matchedSkills: string[];
  missingSkills: string[];
  positiveHighlights: string[];
  negativeHighlights: string[];
  biasFlags: string[];
  summary: string;
}

const KNOWN_SKILLS = [
  "TypeScript",
  "JavaScript",
  "React",
  "Next.js",
  "Vue",
  "Angular",
  "Node.js",
  "Express",
  "Python",
  "Django",
  "FastAPI",
  "Flask",
  "Java",
  "Spring Boot",
  "Go",
  "Rust",
  "C++",
  "C#",
  ".NET",
  "SQL",
  "PostgreSQL",
  "MySQL",
  "MongoDB",
  "Redis",
  "GraphQL",
  "REST APIs",
  "HTML",
  "CSS",
  "Tailwind CSS",
  "Docker",
  "Kubernetes",
  "AWS",
  "Azure",
  "GCP",
  "Vercel",
  "CI/CD",
  "Git",
  "Jest",
  "Playwright",
  "Cypress",
  "Terraform",
  "Linux",
  "Figma",
  "Sketch",
  "User Research",
  "Wireframing",
  "Design Systems",
  "Accessibility",
  "Tableau",
  "Power BI",
  "Excel",
  "Pandas",
  "NumPy",
  "Spark",
  "Airflow",
  "Machine Learning",
  "TensorFlow",
  "PyTorch",
  "Statistics",
  "SEO",
  "Google Analytics",
  "Content Strategy",
  "Paid Media",
  "HubSpot",
  "Salesforce",
  "Agile",
  "Scrum",
  "Project Management",
  "Budgeting",
  "Forecasting",
  "Financial Modeling",
];

function clampScore(value: unknown): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(1, Math.round(num * 100) / 100));
}

function cleanStringList(value: unknown, maxItems = 8): string[] {
  if (!Array.isArray(value)) return [];
  const unique = new Set<string>();
  for (const item of value) {
    if (typeof item === "string") {
      const trimmed = item.trim();
      if (trimmed) unique.add(trimmed);
    }
    if (unique.size >= maxItems) break;
  }
  return Array.from(unique);
}

function formatCandidateLabel(index: number): string {
  const safe = Number.isFinite(index) && index >= 1 ? Math.floor(index) : 1;
  return `Candidate ${String(safe).padStart(2, "0")}`;
}

function skillAppears(textLower: string, skill: string): boolean {
  const escaped = skill.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = /^[a-z0-9]/i.test(skill) && /[a-z0-9]$/i.test(skill)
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
  const rangeMatches = [...text.matchAll(/\b(20\d{2}|199\d)\s*[–—-]\s*(20\d{2}|present|current)\b/gi)];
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

function evaluateInDemoMode(
  sanitizedResume: string,
  jobDescription: string,
  roleDomain: string,
  candidateLabel: string,
  piiFlags: string[]
): EvaluationResult {
  const jdLower = jobDescription.toLowerCase();
  const resumeLower = sanitizedResume.toLowerCase();

  const jdSkills = KNOWN_SKILLS.filter((skill) => skillAppears(jdLower, skill));
  const fallbackSkills =
    jdSkills.length > 0
      ? jdSkills
      : ["Communication", "Problem Solving", "Collaboration", "Analysis"];

  const matchedSkills = fallbackSkills.filter((skill) =>
    skillAppears(resumeLower, skill)
  );
  const missingSkills = fallbackSkills.filter(
    (skill) => !skillAppears(resumeLower, skill)
  );

  // 1. Skills score
  const skillsRatio =
    fallbackSkills.length > 0
      ? matchedSkills.length / fallbackSkills.length
      : 0.5;
  const skillsScore = clampScore(0.2 + skillsRatio * 0.78);

  // 2. Education score
  const hasMastersOrPhd = /\b(master'?s|m\.s\.?|m\.sc\.?|mba|ph\.?d\.?|doctorate)\b/i.test(
    sanitizedResume
  );
  const hasBachelors = /\b(bachelor'?s|b\.s\.?|b\.sc\.?|b\.a\.?|b\.tech|b\.e\.?|degree|university|college)\b/i.test(
    sanitizedResume
  );
  const stemMatch =
    /\b(computer science|software engineering|information systems|data science|engineering|mathematics|statistics)\b/i.test(
      sanitizedResume
    );
  const roleIsTech = /engineering|data|software/i.test(roleDomain);

  let educationScore = 0.48;
  if (hasMastersOrPhd) {
    educationScore = stemMatch || !roleIsTech ? 0.92 : 0.78;
  } else if (hasBachelors) {
    educationScore = stemMatch || !roleIsTech ? 0.84 : 0.64;
  }
  educationScore = clampScore(educationScore);

  // 3. Experience score
  const resumeYears = estimateYears(sanitizedResume);
  const jdYears = estimateYears(jobDescription) || 3;
  const hasQuantifiedImpact = /\b\d+%|\$\d+|\bcut\b|\breduced\b|\bincreased\b|\bimproved\b|\bbuilt\b|\bdesigned\b|\bled\b/i.test(
    sanitizedResume
  );
  const yearsRatio = Math.min(1, resumeYears / Math.max(1, jdYears));
  const experienceScore = clampScore(
    0.25 + yearsRatio * 0.52 + (hasQuantifiedImpact ? 0.16 : 0) + (skillsRatio > 0.5 ? 0.05 : 0)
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
    positiveHighlights.push("Includes concrete project outcomes and measurable impact");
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
  if (roleIsTech && hasBachelors && !stemMatch) {
    negativeHighlights.push("Academic background is adjacent rather than directly in CS/Engineering");
  }
  if (negativeHighlights.length === 0) {
    negativeHighlights.push("Confirm depth of hands-on ownership during an interview");
  }

  const tierText =
    finalScore >= 75
      ? "Strong overall alignment with the role"
      : finalScore >= 50
      ? "Partial alignment with several transferable strengths"
      : "Limited overlap with the core requirements of this role";

  const summary = `${tierText}. Matched ${matchedSkills.length} of ${fallbackSkills.length} detected role skills${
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
    demoMode: true,
  };
}

function getGeminiApiKey(): string | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || key === "your_key_here") {
    return null;
  }
  return key;
}

export async function GET() {
  return NextResponse.json({ liveMode: Boolean(getGeminiApiKey()) });
}

export async function POST(req: NextRequest) {
  let body: EvaluateRequestBody;
  try {
    body = (await req.json()) as EvaluateRequestBody;
  } catch {
    return NextResponse.json(
      { error: "Invalid request body. Expected JSON." },
      { status: 400 }
    );
  }

  const rawResume = typeof body.resumeText === "string" ? body.resumeText.trim() : "";
  const rawJd = typeof body.jobDescription === "string" ? body.jobDescription.trim() : "";
  const roleDomain =
    typeof body.roleDomain === "string" && body.roleDomain.trim()
      ? body.roleDomain.trim()
      : "General";
  const candidateIndex =
    typeof body.candidateIndex === "number" ? body.candidateIndex : 1;

  if (!rawResume || rawResume.length < 20) {
    return NextResponse.json(
      { error: "Resume text is too short to evaluate." },
      { status: 400 }
    );
  }

  if (!rawJd || rawJd.length < 20) {
    return NextResponse.json(
      { error: "Please provide a slightly longer job description." },
      { status: 400 }
    );
  }

  const trimmedResume = rawResume.slice(0, 14000);
  const trimmedJd = rawJd.slice(0, 6000);
  const candidateLabel = formatCandidateLabel(candidateIndex);

  // Strip obvious PII for blind screening before any scoring happens.
  const { sanitizedText, flags: piiFlags } = maskResumePII(trimmedResume);

  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    const demoResult = evaluateInDemoMode(
      sanitizedText,
      trimmedJd,
      roleDomain,
      candidateLabel,
      piiFlags
    );
    return NextResponse.json(demoResult);
  }

  const model = process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash";
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const systemPrompt = `You are a fair, objective blind-screening panel of 3 specialized reviewers evaluating one anonymized resume against a job description.
Stay calm, concise, plain-spoken, and completely free of hype or buzzwords. Never infer gender, race, age, nationality, or identity.

Score each dimension independently from 0.0 to 1.0:
1. Education Reviewer (educationScore): degree relevance, academic alignment, or clear equivalent practical training.
2. Skills Reviewer (skillsScore): technical tools, frameworks, domain methods, and certifications required by the job description.
3. Experience Reviewer (experienceScore): role relevance, project depth, ownership, and duration.

Return strict JSON matching the schema:
- matchedSkills: concrete skills/tools explicitly supported by both the JD and resume.
- missingSkills: concrete skills/requirements from the JD missing or unclear in the resume.
- positiveHighlights: 2 to 4 short, factual strengths (no fluff).
- negativeHighlights: 1 to 3 short, constructive gaps or follow-up questions.
- biasFlags: any remaining bias-prone cues visible in the text (e.g., graduation year age cues, gendered phrasing, prestige bias), or an empty array if clean.
- summary: 2 calm, plain sentences summarizing fit.`;

  const userPrompt = `Role domain: ${roleDomain}

Job description:
"""
${trimmedJd}
"""

Anonymized resume (${candidateLabel}):
"""
${sanitizedText}
"""`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8500);

  const generationConfig: Record<string, unknown> = {
    temperature: 0.2,
    responseMimeType: "application/json",
    responseSchema: {
      type: "OBJECT",
      required: [
        "educationScore",
        "skillsScore",
        "experienceScore",
        "matchedSkills",
        "missingSkills",
        "positiveHighlights",
        "negativeHighlights",
        "biasFlags",
        "summary",
      ],
      properties: {
        educationScore: { type: "NUMBER" },
        skillsScore: { type: "NUMBER" },
        experienceScore: { type: "NUMBER" },
        matchedSkills: { type: "ARRAY", items: { type: "STRING" } },
        missingSkills: { type: "ARRAY", items: { type: "STRING" } },
        positiveHighlights: { type: "ARRAY", items: { type: "STRING" } },
        negativeHighlights: { type: "ARRAY", items: { type: "STRING" } },
        biasFlags: { type: "ARRAY", items: { type: "STRING" } },
        summary: { type: "STRING" },
      },
    },
  };

  // Disable thinking tokens on Gemini 2.5 Flash so responses stay fast under Vercel's 10s limit.
  if (/^gemini-2\.5-flash/i.test(model)) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: systemPrompt }],
        },
        contents: [
          {
            role: "user",
            parts: [{ text: userPrompt }],
          },
        ],
        generationConfig,
      }),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      console.error("Gemini API error:", response.status, errText);
      const isInvalidKey =
        response.status === 401 ||
        response.status === 403 ||
        (response.status === 400 && /API_KEY_INVALID|invalid api key/i.test(errText));
      return NextResponse.json(
        {
          error: isInvalidKey
            ? "Your GEMINI_API_KEY was rejected. Please verify it in your environment settings."
            : response.status === 429
            ? "Rate limit reached on the Gemini API. Please wait a moment and try again."
            : "Could not complete the review with the Gemini API.",
        },
        { status: 502 }
      );
    }

    const payload = (await response.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: string }>;
        };
      }>;
    };

    const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      return NextResponse.json(
        { error: "Received an empty response while reviewing this resume." },
        { status: 502 }
      );
    }

    const parsed = JSON.parse(rawText) as Partial<GeminiStructuredOutput>;

    const educationScore = clampScore(parsed.educationScore);
    const skillsScore = clampScore(parsed.skillsScore);
    const experienceScore = clampScore(parsed.experienceScore);
    const finalScore = Math.round(
      ((educationScore + skillsScore + experienceScore) / 3) * 100
    );

    const combinedBiasFlags = Array.from(
      new Set([...piiFlags, ...cleanStringList(parsed.biasFlags, 6)])
    );

    const result: EvaluationResult = {
      candidateLabel,
      educationScore,
      skillsScore,
      experienceScore,
      finalScore,
      matchedSkills: cleanStringList(parsed.matchedSkills, 12),
      missingSkills: cleanStringList(parsed.missingSkills, 10),
      positiveHighlights: cleanStringList(parsed.positiveHighlights, 4),
      negativeHighlights: cleanStringList(parsed.negativeHighlights, 4),
      biasFlags: combinedBiasFlags,
      summary:
        typeof parsed.summary === "string" && parsed.summary.trim()
          ? parsed.summary.trim()
          : "Evaluation complete across education, skills, and experience.",
      demoMode: false,
    };

    return NextResponse.json(result);
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    console.error("Evaluation error:", err);
    return NextResponse.json(
      {
        error: isAbort
          ? "This review took too long and timed out. Please try again."
          : "Something went wrong while reviewing this resume.",
      },
      { status: isAbort ? 504 : 500 }
    );
  } finally {
    clearTimeout(timeout);
  }
}
