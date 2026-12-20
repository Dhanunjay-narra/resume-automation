import { NextRequest, NextResponse } from "next/server";
import {
  clampScore,
  evaluateResumeLocally,
  formatCandidateLabel,
} from "@/lib/localScorer";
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
const BACKOFF_DELAYS_MS = [2000, 4000];
const PER_ATTEMPT_TIMEOUT_MS = 8500;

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
  if (lower.includes("flash-lite")) score += 8;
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
  if (!res.ok) return [];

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

function redactKey(message: string, apiKey: string): string {
  if (!apiKey) return message;
  return message.split(apiKey).join("[REDACTED]");
}

function extractGeminiErrorInfo(
  errText: string,
  retryAfterHeader: string | null,
  apiKey: string
): { detail: string; retryAfterMs?: number; isDailyQuota: boolean } {
  const safe = redactKey(errText, apiKey).trim();
  let detail = safe.slice(0, 220);
  let retryAfterMs: number | undefined;
  let isDailyQuota = false;

  if (retryAfterHeader) {
    const secs = Number(retryAfterHeader);
    if (Number.isFinite(secs) && secs > 0) {
      retryAfterMs = Math.min(secs * 1000, 60000);
    }
  }

  try {
    const parsed = JSON.parse(safe) as {
      error?: {
        message?: string;
        status?: string;
        details?: Array<{
          "@type"?: string;
          retryDelay?: string;
          violations?: Array<{ quotaId?: string }>;
        }>;
      };
    };
    const msg = parsed.error?.message?.trim() || "";
    const status = parsed.error?.status?.trim() || "";
    detail = [status, msg].filter(Boolean).join(": ").slice(0, 240);

    for (const d of parsed.error?.details ?? []) {
      if (typeof d.retryDelay === "string") {
        const match = d.retryDelay.match(/([\d.]+)s/);
        if (match) {
          const ms = Math.ceil(parseFloat(match[1]) * 1000);
          if (Number.isFinite(ms) && ms > 0) {
            retryAfterMs = Math.min(ms, 60000);
          }
        }
      }
      if (
        Array.isArray(d.violations) &&
        d.violations.some((v) => /PerDay|Daily/i.test(v.quotaId ?? ""))
      ) {
        isDailyQuota = true;
      }
    }
    if (/per day|daily quota|free_tier_requests.*day/i.test(msg)) {
      isDailyQuota = true;
    }
  } catch {
    // Plain text error body — already sliced into detail.
  }

  return { detail, retryAfterMs, isDailyQuota };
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
    // Fall through to regex extraction.
  }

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
      { error: "Invalid request body. Expected JSON.", code: "BAD_REQUEST" },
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

  const cleanResume = truncateText(sanitizeText(rawResume), MAX_RESUME_CHARS);
  const cleanJd = truncateText(sanitizeText(rawJd), MAX_JD_CHARS);

  if (countReadableChars(cleanResume) < 20) {
    return NextResponse.json(
      {
        error:
          "This resume has very little readable text. Please upload a text-based PDF, DOCX, or TXT file.",
        code: "TOO_SHORT",
      },
      { status: 400 }
    );
  }

  if (countReadableChars(cleanJd) < 20) {
    return NextResponse.json(
      {
        error: "Please enter slightly more role details.",
        code: "TOO_SHORT",
      },
      { status: 400 }
    );
  }

  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    return NextResponse.json(
      evaluateResumeLocally({
        resumeText: cleanResume,
        jobDescription: cleanJd,
        roleDomain,
        candidateIndex,
        demoMode: true,
      })
    );
  }

  const candidateLabel = formatCandidateLabel(candidateIndex);
  const { sanitizedText, flags: piiFlags } = maskResumePII(cleanResume);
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
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: "user", parts: [{ text: userPrompt }] }],
      generationConfig: includeSchema
        ? { responseMimeType: "application/json", temperature: 0.2, responseSchema }
        : { responseMimeType: "application/json", temperature: 0.2 },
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
    let lastRetryAfterMs: number | undefined;
    let lastIsDailyQuota = false;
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
              content?: { parts?: Array<{ text?: string }> };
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
      const info = extractGeminiErrorInfo(
        errText,
        response.headers.get("retry-after"),
        apiKey
      );
      lastDetail = info.detail;
      lastRetryAfterMs = info.retryAfterMs;
      lastIsDailyQuota = info.isDailyQuota;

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
            code: "INVALID_KEY",
          },
          { status: 502 }
        );
      }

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

        if (
          isOverloaded503 &&
          retriesUsed < BACKOFF_DELAYS_MS.length &&
          queue.length > 0
        ) {
          const delayMs = BACKOFF_DELAYS_MS[retriesUsed];
          retriesUsed += 1;
          await sleep(delayMs);
        }
        continue;
      }

      if (response.status === 429) {
        lastFailureKind = "rate_limit";
        // Do not burn lambda time waiting on a hard daily quota — let the client handle fallback cleanly.
        if (lastIsDailyQuota) {
          break;
        }
        // Only retry in-lambda if wait time is short; otherwise bubble retryAfterMs to the smart queue.
        const serverWait = lastRetryAfterMs ?? BACKOFF_DELAYS_MS[retriesUsed] ?? 2000;
        if (retriesUsed < BACKOFF_DELAYS_MS.length && serverWait <= 5000) {
          retriesUsed += 1;
          await sleep(Math.max(BACKOFF_DELAYS_MS[retriesUsed - 1], serverWait));
          queue.unshift(candidateModel);
          continue;
        }
        break;
      }

      if (response.status === 500) {
        lastFailureKind = "api";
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
      if (lastFailureKind === "rate_limit" || lastStatus === 429) {
        return NextResponse.json(
          {
            error: lastIsDailyQuota
              ? "Daily Gemini API quota reached for today."
              : "Rate limit reached on the Gemini API.",
            code: lastIsDailyQuota ? "QUOTA_EXCEEDED" : "RATE_LIMIT",
            retryAfterMs: lastIsDailyQuota ? undefined : lastRetryAfterMs ?? 10000,
          },
          { status: 429 }
        );
      }

      let friendlyError = "Review could not be completed right now.";
      let code = "TRANSIENT";
      if (lastFailureKind === "timeout" || lastStatus === 504) {
        friendlyError = "This resume took too long to review.";
        code = "TIMEOUT";
      } else if (lastFailureKind === "parse") {
        friendlyError = "Received an unreadable response for this resume.";
        code = "PARSE_ERROR";
      } else if (lastFailureKind === "model" || lastStatus === 404) {
        friendlyError =
          "No compatible Gemini Flash model is available for this API key.";
        code = "MODEL_UNAVAILABLE";
      } else if (lastStatus === 503) {
        friendlyError = "Gemini is temporarily busy.";
        code = "OVERLOADED";
      }

      return NextResponse.json(
        { error: friendlyError, code },
        { status: lastStatus === 504 ? 504 : 502 }
      );
    }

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
      scoredBy: "gemini",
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
          ? "This review took too long and timed out."
          : "Something went wrong while reviewing this resume.",
        code: isAbort ? "TIMEOUT" : "TRANSIENT",
      },
      { status: isAbort ? 504 : 500 }
    );
  }
}
