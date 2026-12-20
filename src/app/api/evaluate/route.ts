import { NextRequest, NextResponse } from "next/server";
import {
  clampScore,
  evaluateResumeLocally,
  formatCandidateLabel,
} from "@/lib/localScorer";
import { maskResumePII } from "@/lib/pii";
import {
  countReadableChars,
  sanitizeText,
  truncateText,
} from "@/lib/sanitize";
import type { EvaluationResult } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 15;
export const dynamic = "force-dynamic";

const FAST_RESUME_CHARS = 6500;
const FAST_JD_CHARS = 3500;
const TOTAL_BUDGET_MS = 6500;
const PER_ATTEMPT_MAX_MS = 4500;
const MODEL_CACHE_TTL_MS = 30 * 60 * 1000;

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

interface GeminiListModelsResponse {
  models?: Array<{
    name?: string;
    supportedGenerationMethods?: string[];
  }>;
}

const FALLBACK_FLASH_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3-flash",
  "gemini-3.6-flash",
  "gemini-3.8-flash",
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

let cachedFlashModels: string[] = [];
let cachedModelsAt = 0;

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

function scoreFlashModel(modelId: string): number {
  const lower = modelId.toLowerCase();
  const versionMatch = lower.match(/^gemini-(\d+(?:\.\d+)?)/);
  const version = versionMatch ? parseFloat(versionMatch[1]) : 0;
  let score = version * 100;

  if (!/(preview|exp)/i.test(lower)) score += 20;
  // Strongly prefer flash-lite for lowest latency.
  if (lower.includes("flash-lite")) score += 35;
  if (lower === "gemini-2.5-flash") score -= 200;

  return score;
}

async function discoverFlashModels(
  apiKey: string,
  timeoutMs: number
): Promise<string[]> {
  if (timeoutMs < 600) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(
        apiKey
      )}`,
      { method: "GET", signal: controller.signal }
    );
    if (!res.ok) return [];

    const data = (await res.json()) as GeminiListModelsResponse;
    const candidates = (data.models ?? [])
      .filter((m) => {
        const methods = m.supportedGenerationMethods ?? [];
        if (!methods.includes("generateContent")) return false;
        const rawName = (m.name ?? "").replace(/^models\//, "");
        if (!/^gemini-.*flash/i.test(rawName)) return false;
        if (
          EXCLUDED_MODEL_KEYWORDS.some((kw) => rawName.toLowerCase().includes(kw))
        ) {
          return false;
        }
        return true;
      })
      .map((m) => (m.name ?? "").replace(/^models\//, ""))
      .filter(Boolean);

    return Array.from(new Set(candidates)).sort(
      (a, b) => scoreFlashModel(b) - scoreFlashModel(a)
    );
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function redactKey(message: string, apiKey: string): string {
  if (!apiKey) return message;
  return message.split(apiKey).join("[REDACTED]");
}

function parseModelJson(rawText: string): Partial<GeminiStructuredOutput> {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    const parsed = JSON.parse(cleaned) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Partial<GeminiStructuredOutput>;
    }
  } catch {
    // Fall through to outermost object regex extraction.
  }

  const match = cleaned.match(/\{[\s\S]*\}/);
  if (match) {
    const parsed = JSON.parse(match[0]) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Partial<GeminiStructuredOutput>;
    }
  }

  throw new Error("Could not parse JSON response.");
}

function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...init, signal: controller.signal }).finally(() =>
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

function buildGenerationConfig(
  modelId: string,
  includeSchema: boolean,
  includeThinking: boolean
): Record<string, unknown> {
  const config: Record<string, unknown> = {
    responseMimeType: "application/json",
    maxOutputTokens: 512,
  };

  const isGemini3 = /^gemini-3/i.test(modelId);
  const isGemini25 = /^gemini-2\.5/i.test(modelId);

  if (!isGemini3) {
    config.temperature = 0.15;
  }

  if (includeThinking) {
    if (isGemini3) {
      config.thinkingConfig = { thinkingLevel: "MINIMAL" };
    } else if (isGemini25 && /flash/i.test(modelId)) {
      config.thinkingConfig = { thinkingBudget: 0 };
    }
  }

  if (includeSchema) {
    config.responseSchema = {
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
  }

  return config;
}

function respondFastFallback(params: {
  cleanResume: string;
  cleanJd: string;
  roleDomain: string;
  candidateIndex: number;
  startMs: number;
  demoMode?: boolean;
}) {
  const result = evaluateResumeLocally({
    resumeText: params.cleanResume,
    jobDescription: params.cleanJd,
    roleDomain: params.roleDomain,
    candidateIndex: params.candidateIndex,
    demoMode: params.demoMode,
  });

  return NextResponse.json(result, {
    headers: {
      "X-Eval-Time-Ms": String(Date.now() - params.startMs),
      "X-Eval-Model": "local",
    },
  });
}

export async function GET() {
  return NextResponse.json({ liveMode: Boolean(getGeminiApiKey()) });
}

export async function POST(req: NextRequest) {
  const startMs = Date.now();
  const deadline = startMs + TOTAL_BUDGET_MS;

  let body: EvaluateRequestBody;
  try {
    body = (await req.json()) as EvaluateRequestBody;
  } catch {
    return NextResponse.json(
      { error: "Invalid request body." },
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

  const cleanResume = truncateText(sanitizeText(rawResume), FAST_RESUME_CHARS);
  const cleanJd = truncateText(sanitizeText(rawJd), FAST_JD_CHARS);

  if (countReadableChars(cleanResume) < 20) {
    return NextResponse.json(
      {
        error:
          "This PDF appears to be image-based/scanned. Please upload a text-based PDF, DOCX, or TXT file.",
      },
      { status: 400 }
    );
  }

  if (countReadableChars(cleanJd) < 20) {
    return NextResponse.json(
      { error: "Please enter slightly more role details." },
      { status: 400 }
    );
  }

  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    return respondFastFallback({
      cleanResume,
      cleanJd,
      roleDomain,
      candidateIndex,
      startMs,
      demoMode: true,
    });
  }

  const candidateLabel = formatCandidateLabel(candidateIndex);
  const { sanitizedText, flags: piiFlags } = maskResumePII(cleanResume);
  const envModel = process.env.GEMINI_MODEL?.trim().replace(/^models\//, "");

  const systemPrompt = `You are a fair blind-screening panel of 3 reviewers (Education, Skills, Experience). Evaluate one anonymized resume against the role details objectively and concisely. Never infer gender, race, age, nationality, or identity.
Return strict JSON only:
- educationScore, skillsScore, experienceScore: 0.0 to 1.0
- matchedSkills: string[] (up to 10)
- missingSkills: string[] (up to 8)
- positiveHighlights: string[] (2 to 3 short facts)
- negativeHighlights: string[] (1 to 2 short gaps)
- biasFlags: string[] (empty if clean)
- summary: 2 calm, plain sentences.`;

  const userPrompt = `Domain: ${roleDomain}
Role:
${cleanJd}

Resume (${candidateLabel}):
${sanitizedText}`;

  const cacheValid =
    cachedFlashModels.length > 0 &&
    Date.now() - cachedModelsAt < MODEL_CACHE_TTL_MS;

  let queue: string[] = Array.from(
    new Set([
      ...(envModel ? [envModel] : []),
      ...(cacheValid ? cachedFlashModels : []),
      ...FALLBACK_FLASH_MODELS,
    ])
  );

  const triedModels = new Set<string>();
  let listAttempted = cacheValid;
  let includeThinking = true;
  let includeSchema = true;
  let iterations = 0;

  while (queue.length > 0 && iterations < 5) {
    const remainingMs = deadline - Date.now();
    if (remainingMs < 900) break;

    iterations += 1;
    const candidateModel = queue.shift() as string;
    if (triedModels.has(candidateModel)) continue;
    triedModels.add(candidateModel);

    const attemptTimeout = Math.min(PER_ATTEMPT_MAX_MS, remainingMs - 200);
    if (attemptTimeout < 800) break;

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      candidateModel
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    try {
      const response = await fetchWithTimeout(
        endpoint,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: "user", parts: [{ text: userPrompt }] }],
            generationConfig: buildGenerationConfig(
              candidateModel,
              includeSchema,
              includeThinking
            ),
          }),
        },
        attemptTimeout
      );

      if (response.ok) {
        const payload = (await response.json()) as {
          candidates?: Array<{
            content?: { parts?: Array<{ text?: string }> };
          }>;
        };
        const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text;
        if (rawText) {
          const parsed = parseModelJson(rawText);
          const educationScore = clampScore(parsed.educationScore);
          const skillsScore = clampScore(parsed.skillsScore);
          const experienceScore = clampScore(parsed.experienceScore);
          const finalScore = Math.round(
            ((educationScore + skillsScore + experienceScore) / 3) * 100
          );

          // Promote working model to front of cache so next calls are instant.
          cachedFlashModels = [
            candidateModel,
            ...cachedFlashModels.filter((m) => m !== candidateModel),
          ];
          cachedModelsAt = Date.now();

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
            biasFlags: Array.from(
              new Set([...piiFlags, ...cleanStringList(parsed.biasFlags, 6)])
            ),
            summary:
              typeof parsed.summary === "string" && parsed.summary.trim()
                ? parsed.summary.trim()
                : "Evaluation complete across education, skills, and experience.",
            demoMode: false,
            scoredBy: "gemini",
          };

          return NextResponse.json(result, {
            headers: {
              "X-Eval-Time-Ms": String(Date.now() - startMs),
              "X-Eval-Model": candidateModel,
            },
          });
        }
        continue;
      }

      const errText = redactKey(await response.text().catch(() => ""), apiKey);
      console.error(
        `Gemini API (${candidateModel}) HTTP ${response.status}:`,
        errText.slice(0, 200)
      );

      // Compatibility fallback if a model rejects thinkingConfig or responseSchema.
      if (response.status === 400 && includeThinking && /thinking/i.test(errText)) {
        includeThinking = false;
        triedModels.delete(candidateModel);
        queue.unshift(candidateModel);
        continue;
      }
      if (response.status === 400 && includeSchema && /schema/i.test(errText)) {
        includeSchema = false;
        triedModels.delete(candidateModel);
        queue.unshift(candidateModel);
        continue;
      }

      // Immediately fall back locally on rate-limit so batches never stall or show errors.
      if (response.status === 429) {
        break;
      }

      // Discover live available flash models once if 404 encountered.
      if (response.status === 404 && !listAttempted) {
        listAttempted = true;
        const left = deadline - Date.now();
        const discovered = await discoverFlashModels(
          apiKey,
          Math.min(1800, left - 600)
        );
        if (discovered.length > 0) {
          cachedFlashModels = discovered;
          cachedModelsAt = Date.now();
          queue = [
            ...discovered.filter((m) => !triedModels.has(m)),
            ...queue.filter((m) => !triedModels.has(m) && !discovered.includes(m)),
          ];
        }
      }
    } catch (err) {
      console.error(
        `Gemini attempt (${candidateModel}) error:`,
        redactKey(err instanceof Error ? err.message : String(err), apiKey)
      );
      // Continue quickly to next model only if budget remains.
    }
  }

  // Seamless, instant zero-error completion within budget.
  return respondFastFallback({
    cleanResume,
    cleanJd,
    roleDomain,
    candidateIndex,
    startMs,
  });
}
