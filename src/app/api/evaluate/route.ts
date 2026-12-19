import { NextRequest, NextResponse } from "next/server";
import { maskResumePII } from "@/lib/pii";
import {
  countReadableChars,
  MAX_JD_CHARS,
  MAX_RESUME_CHARS,
  sanitizeText,
  truncateText,
} from "@/lib/sanitize";
import type { EvaluationResult } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 30;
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

interface GeminiListModelsResponse {
  models?: Array<{
    name?: string;
    supportedGenerationMethods?: string[];
  }>;
}

const FALLBACK_FLASH_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.6-flash",
  "gemini-3.8-flash",
  "gemini-3-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.0-flash",
];

const EXCLUDED_MODEL_KEYWORDS = [
  "tts",
  "image",
  "audio",
  "embedding",
  "live",
  "native",
  "robotics",
  "computer-use",
  "vision",
];

const MODEL_CACHE_TTL_MS = 15 * 60 * 1000;
let cachedFlashModels: string[] = [];
let cachedModelsAt = 0;

function scoreFlashModel(modelId: string): number {
  const lower = modelId.toLowerCase();
  const versionMatch = lower.match(/^gemini-(\d+(?:\.\d+)?)/);
  const version = versionMatch ? parseFloat(versionMatch[1]) : 0;
  let score = version * 100;

  // Prefer stable models over preview/experimental builds of the same version.
  if (!/(preview|exp)/i.test(lower)) score += 20;
  // Slight preference for flash-lite for fast, reliable Vercel 10s responses.
  if (lower.includes("flash-lite")) score += 8;
  // Avoid explicitly selecting deprecated 2.5-flash if newer options exist.
  if (lower === "gemini-2.5-flash") score -= 150;

  return score;
}

async function discoverFlashModels(
  apiKey: string,
  signal: AbortSignal
): Promise<string[]> {
  const listUrl = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(
    apiKey
  )}`;
  const res = await fetch(listUrl, { method: "GET", signal });
  if (!res.ok) {
    return [];
  }

  const data = (await res.json()) as GeminiListModelsResponse;
  const models = data.models ?? [];

  const candidates = models
    .filter((m) => {
      const methods = m.supportedGenerationMethods ?? [];
      if (!methods.includes("generateContent")) return false;
      const rawName = (m.name ?? "").replace(/^models\//, "");
      if (!/^gemini-.*flash/i.test(rawName)) return false;
      if (EXCLUDED_MODEL_KEYWORDS.some((kw) => rawName.toLowerCase().includes(kw))) {
        return false;
      }
      return true;
    })
    .map((m) => (m.name ?? "").replace(/^models\//, ""))
    .filter(Boolean);

  return Array.from(new Set(candidates)).sort(
    (a, b) => scoreFlashModel(b) - scoreFlashModel(a)
  );
}

const BACKOFF_DELAYS_MS = [2000, 4000];
const PER_ATTEMPT_TIMEOUT_MS = 8500;

function redactKey(message: string, apiKey: string): string {
  if (!apiKey) return message;
  return message.split(apiKey).join("[REDACTED]");
}

function extractGeminiErrorDetail(errText: string, apiKey: string): string {
  const safe = redactKey(errText, apiKey).trim();
  if (!safe) return "";
  try {
    const parsed = JSON.parse(safe) as {
      error?: { message?: string; status?: string };
    };
    const msg = parsed.error?.message?.trim() || "";
    const status = parsed.error?.status?.trim() || "";
    return [status, msg].filter(Boolean).join(": ").slice(0, 220);
  } catch {
    return safe.slice(0, 220);
  }
}

function parseModelJson(rawText: string): Partial<GeminiStructuredOutput> {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  // First try direct parse of the fence-stripped string.
  try {
    const parsed = JSON.parse(cleaned) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Partial<GeminiStructuredOutput>;
    }
  } catch {
    // Fall through to outermost object regex extraction.
  }

  // Regex-extract the outermost { ... } block in case stray prose appeared.
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (match) {
    const parsed = JSON.parse(match[0]) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Partial<GeminiStructuredOutput>;
    }
  }

  throw new Error("Could not parse structured JSON response.");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const attemptController = new AbortController();
  const timer = setTimeout(() => attemptController.abort(), timeoutMs);
  return fetch(url, { ...init, signal: attemptController.signal }).finally(() =>
    clearTimeout(timer)
  );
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

  const rawResume = typeof body.resumeText === "string" ? body.resumeText : "";
  const rawJd = typeof body.jobDescription === "string" ? body.jobDescription : "";
  const roleDomain =
    typeof body.roleDomain === "string" && body.roleDomain.trim()
      ? sanitizeText(body.roleDomain).slice(0, 80) || "General"
      : "General";
  const candidateIndex =
    typeof body.candidateIndex === "number" ? body.candidateIndex : 1;

  // Sanitize and cleanly cap both inputs to prevent control-char/token-overflow 400 errors.
  const cleanResume = truncateText(sanitizeText(rawResume), MAX_RESUME_CHARS);
  const cleanJd = truncateText(sanitizeText(rawJd), MAX_JD_CHARS);

  if (countReadableChars(cleanResume) < 20) {
    return NextResponse.json(
      {
        error:
          "This resume has very little readable text. Please upload a text-based PDF, DOCX, or TXT file.",
      },
      { status: 400 }
    );
  }

  if (countReadableChars(cleanJd) < 20) {
    return NextResponse.json(
      { error: "Please provide a slightly longer job description." },
      { status: 400 }
    );
  }

  const candidateLabel = formatCandidateLabel(candidateIndex);

  // Strip obvious PII for blind screening before any scoring happens.
  const { sanitizedText, flags: piiFlags } = maskResumePII(cleanResume);

  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    const demoResult = evaluateInDemoMode(
      sanitizedText,
      cleanJd,
      roleDomain,
      candidateLabel,
      piiFlags
    );
    return NextResponse.json(demoResult);
  }

  const envModel = process.env.GEMINI_MODEL?.trim().replace(/^models\//, "");

  const systemPrompt = `You are a fair, objective blind-screening panel of 3 specialized reviewers evaluating one anonymized resume against a job description.
Stay calm, concise, plain-spoken, and completely free of hype or buzzwords. Never infer gender, race, age, nationality, or identity.

Score each dimension independently from 0.0 to 1.0:
1. Education Reviewer (educationScore): degree relevance, academic alignment, or clear equivalent practical training.
2. Skills Reviewer (skillsScore): technical tools, frameworks, domain methods, and certifications required by the job description.
3. Experience Reviewer (experienceScore): role relevance, project depth, ownership, and duration.

Return ONLY valid JSON with these exact keys (no markdown fences, no commentary):
- educationScore: number between 0.0 and 1.0
- skillsScore: number between 0.0 and 1.0
- experienceScore: number between 0.0 and 1.0
- matchedSkills: string[] of concrete skills/tools supported by both the JD and resume
- missingSkills: string[] of concrete skills/requirements from the JD missing or unclear in the resume
- positiveHighlights: string[] of 2 to 4 short, factual strengths
- negativeHighlights: string[] of 1 to 3 short, constructive gaps or follow-up questions
- biasFlags: string[] of any remaining bias-prone cues visible in the text, or [] if clean
- summary: 2 calm, plain sentences summarizing fit.`;

  const userPrompt = `Role domain: ${roleDomain}

Job description:
"""
${cleanJd}
"""

Anonymized resume (${candidateLabel}):
"""
${sanitizedText}
"""`;

  const responseSchema = {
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
  };

  const buildRequestBody = (includeSchema: boolean) =>
    JSON.stringify({
      systemInstruction: {
        parts: [{ text: systemPrompt }],
      },
      contents: [
        {
          role: "user",
          parts: [{ text: userPrompt }],
        },
      ],
      generationConfig: includeSchema
        ? {
            responseMimeType: "application/json",
            temperature: 0.2,
            responseSchema,
          }
        : {
            responseMimeType: "application/json",
            temperature: 0.2,
          },
    });

  const bodyWithSchema = buildRequestBody(true);
  const bodyJsonOnly = buildRequestBody(false);

  try {
    const cacheValid =
      cachedFlashModels.length > 0 &&
      Date.now() - cachedModelsAt < MODEL_CACHE_TTL_MS;

    const initialQueue = Array.from(
      new Set([
        ...(envModel ? [envModel] : []),
        ...(cacheValid ? cachedFlashModels : []),
        ...FALLBACK_FLASH_MODELS,
      ])
    );

    const unavailableModels = new Set<string>();
    let listModelsAttempted = cacheValid;
    let useSchema = true;
    let schemaFallbackUsed = false;
    let retriesUsed = 0;
    let queue: string[] = [...initialQueue];
    let lastStatus = 502;
    let lastDetail = "";
    let lastFailureKind: "rate_limit" | "timeout" | "parse" | "model" | "api" =
      "api";
    let winningModel = "";
    let parsed: Partial<GeminiStructuredOutput> | null = null;
    let maxIterations = 8;

    while (queue.length > 0 && maxIterations > 0) {
      maxIterations -= 1;
      const candidateModel = queue.shift() as string;
      if (unavailableModels.has(candidateModel)) continue;

      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        candidateModel
      )}:generateContent?key=${encodeURIComponent(apiKey)}`;

      let response: Response;
      try {
        response = await fetchWithTimeout(
          endpoint,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: useSchema ? bodyWithSchema : bodyJsonOnly,
          },
          PER_ATTEMPT_TIMEOUT_MS
        );
      } catch (fetchErr) {
        const isTimeout =
          fetchErr instanceof Error && fetchErr.name === "AbortError";
        lastFailureKind = "timeout";
        lastStatus = isTimeout ? 504 : 502;
        lastDetail = isTimeout
          ? `Request timed out after ${PER_ATTEMPT_TIMEOUT_MS}ms`
          : redactKey(
              fetchErr instanceof Error ? fetchErr.message : String(fetchErr),
              apiKey
            );
        console.error(
          `Gemini network error (${candidateModel}):`,
          lastStatus,
          lastDetail
        );

        if (retriesUsed < BACKOFF_DELAYS_MS.length) {
          const delayMs = BACKOFF_DELAYS_MS[retriesUsed];
          retriesUsed += 1;
          await sleep(delayMs);
          queue.unshift(candidateModel);
          continue;
        }
        break;
      }

      if (response.ok) {
        try {
          const payload = (await response.json()) as {
            candidates?: Array<{
              content?: {
                parts?: Array<{ text?: string }>;
              };
              finishReason?: string;
            }>;
          };
          const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text;
          if (!rawText) {
            const finishReason = payload.candidates?.[0]?.finishReason || "empty";
            throw new Error(`Empty response text (finishReason: ${finishReason}).`);
          }
          parsed = parseModelJson(rawText);
          winningModel = candidateModel;
          break;
        } catch (parseErr) {
          lastFailureKind = "parse";
          lastStatus = 502;
          lastDetail = redactKey(
            parseErr instanceof Error ? parseErr.message : String(parseErr),
            apiKey
          );
          console.error(`Gemini JSON parse error (${candidateModel}):`, lastDetail);

          if (retriesUsed < BACKOFF_DELAYS_MS.length) {
            const delayMs = BACKOFF_DELAYS_MS[retriesUsed];
            retriesUsed += 1;
            await sleep(delayMs);
            queue.unshift(candidateModel);
            continue;
          }
          break;
        }
      }

      lastStatus = response.status;
      const errText = await response.text().catch(() => "");
      lastDetail = extractGeminiErrorDetail(errText, apiKey);
      console.error(
        `Gemini API error (${candidateModel}): HTTP ${response.status}`,
        lastDetail
      );

      const isInvalidKey =
        response.status === 401 ||
        response.status === 403 ||
        (response.status === 400 &&
          /API_KEY_INVALID|invalid api key/i.test(lastDetail));

      if (isInvalidKey) {
        return NextResponse.json(
          {
            error:
              "Your GEMINI_API_KEY was rejected. Please verify it in your environment settings.",
          },
          { status: 502 }
        );
      }

      // If a model rejects responseSchema, retry cleanly with strict JSON mode only.
      if (
        response.status === 400 &&
        useSchema &&
        !schemaFallbackUsed &&
        /schema|responseSchema/i.test(lastDetail)
      ) {
        schemaFallbackUsed = true;
        useSchema = false;
        queue.unshift(candidateModel);
        continue;
      }

      const isModelNotFound =
        response.status === 404 ||
        /no longer available|not found|not supported for generateContent/i.test(
          lastDetail
        );

      const isOverloaded503 = response.status === 503;

      if (isModelNotFound || isOverloaded503) {
        unavailableModels.add(candidateModel);
        lastFailureKind = isOverloaded503 ? "api" : "model";

        if (!listModelsAttempted) {
          listModelsAttempted = true;
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 3500);
          const discovered: string[] = await discoverFlashModels(
            apiKey,
            controller.signal
          )
            .catch((): string[] => [])
            .finally(() => clearTimeout(timer));
          if (discovered.length > 0) {
            cachedFlashModels = discovered;
            cachedModelsAt = Date.now();
            queue = [
              ...discovered.filter((m) => !unavailableModels.has(m)),
              ...queue.filter(
                (m) => !unavailableModels.has(m) && !discovered.includes(m)
              ),
            ];
          }
        }

        // For 503 overload, wait with exponential backoff before trying fallback model.
        if (isOverloaded503 && retriesUsed < BACKOFF_DELAYS_MS.length && queue.length > 0) {
          const delayMs = BACKOFF_DELAYS_MS[retriesUsed];
          retriesUsed += 1;
          await sleep(delayMs);
        }
        continue;
      }

      const isRateOrTransient =
        response.status === 429 || response.status === 500;

      if (isRateOrTransient) {
        lastFailureKind = response.status === 429 ? "rate_limit" : "api";
        if (retriesUsed < BACKOFF_DELAYS_MS.length) {
          const delayMs = BACKOFF_DELAYS_MS[retriesUsed];
          retriesUsed += 1;
          await sleep(delayMs);
          queue.unshift(candidateModel);
          continue;
        }
        break;
      }

      lastFailureKind = "api";
      break;
    }

    if (!parsed) {
      let friendlyError =
        "Review could not be completed right now. Click Retry to try this resume again.";
      if (lastFailureKind === "rate_limit" || lastStatus === 429) {
        friendlyError =
          "Rate limit reached on the Gemini API. Wait a few seconds, then click Retry.";
      } else if (lastFailureKind === "timeout" || lastStatus === 504) {
        friendlyError =
          "This resume took too long to review. Click Retry to try again.";
      } else if (lastFailureKind === "parse") {
        friendlyError =
          "Received an unreadable response for this resume. Click Retry to try again.";
      } else if (lastFailureKind === "model" || lastStatus === 404) {
        friendlyError =
          "No compatible Gemini Flash model is available for this API key.";
      } else if (lastStatus === 503) {
        friendlyError =
          "Gemini is temporarily busy. Wait a moment, then click Retry.";
      }

      return NextResponse.json(
        { error: friendlyError },
        { status: lastStatus === 504 ? 504 : 502 }
      );
    }

    // Keep the working model at the front of the warm-lambda cache.
    if (winningModel) {
      cachedFlashModels = [
        winningModel,
        ...cachedFlashModels.filter((m) => m !== winningModel),
      ];
      cachedModelsAt = Date.now();
    }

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
    console.error(
      "Evaluation error:",
      redactKey(err instanceof Error ? err.message : String(err), apiKey)
    );
    return NextResponse.json(
      {
        error: isAbort
          ? "This review took too long and timed out. Click Retry to try again."
          : "Something went wrong while reviewing this resume. Click Retry to try again.",
      },
      { status: isAbort ? 504 : 500 }
    );
  }
}
