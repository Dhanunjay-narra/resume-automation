export interface MaskResult {
  sanitizedText: string;
  flags: string[];
}

const HEADER_SKIP_WORDS = new Set([
  "summary",
  "objective",
  "profile",
  "experience",
  "work",
  "employment",
  "education",
  "skills",
  "technical",
  "projects",
  "certifications",
  "resume",
  "cv",
  "curriculum",
  "vitae",
  "contact",
  "about",
  "senior",
  "junior",
  "lead",
  "staff",
  "principal",
  "software",
  "engineer",
  "developer",
  "designer",
  "manager",
  "analyst",
  "product",
  "data",
  "marketing",
  "sales",
  "finance",
  "operations",
  "specialist",
  "coordinator",
  "director",
  "architect",
]);

function looksLikeNameLine(line: string): boolean {
  const cleaned = line.trim();
  if (!cleaned || cleaned.length > 48) return false;
  if (/[0-9@:/\\|]/.test(cleaned)) return false;

  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length < 2 || words.length > 4) return false;

  for (const word of words) {
    if (HEADER_SKIP_WORDS.has(word.toLowerCase().replace(/[^a-z]/g, ""))) {
      return false;
    }
    if (!/^[A-Z][a-zA-Z'’-]*\.?$/.test(word) && !/^[A-Z]{2,}$/.test(word)) {
      return false;
    }
  }
  return true;
}

/**
 * Masks obvious personally identifiable information and demographic cues
 * before evaluation so scoring stays focused on qualifications.
 */
export function maskResumePII(rawText: string): MaskResult {
  let text = rawText.replace(/\r\n/g, "\n");
  const flagSet = new Set<string>();

  // 1. Explicit labeled name fields
  const labeledNameRegex =
    /^(?:full\s+name|name|candidate\s+name)\s*[:\-]\s*[^\n]+$/gim;
  if (labeledNameRegex.test(text)) {
    text = text.replace(labeledNameRegex, "Name: [name removed]");
    flagSet.add("Candidate name removed before review");
  } else {
    // Heuristic: mask a standalone proper-name line at the very top
    const lines = text.split("\n");
    for (let i = 0; i < Math.min(lines.length, 3); i++) {
      const candidateLine = lines[i].trim();
      if (!candidateLine) continue;
      if (looksLikeNameLine(candidateLine)) {
        lines[i] = "[name removed]";
        text = lines.join("\n");
        flagSet.add("Candidate name removed before review");
      }
      break;
    }
  }

  // 2. Email addresses
  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  if (emailRegex.test(text)) {
    text = text.replace(emailRegex, "[email removed]");
    flagSet.add("Contact details masked (email)");
  }

  // 3. Phone numbers (labeled numbers, international, and local formats)
  const labeledPhoneRegex =
    /\b((?:tel|phone|mob|mobile|call|cell|ph)\.?\s*[:\-]?\s*)(\+?\d[\d\s().-]{7,15}\d)\b/gi;
  let maskedPhone = false;
  if (labeledPhoneRegex.test(text)) {
    text = text.replace(labeledPhoneRegex, "$1[phone removed]");
    maskedPhone = true;
  }

  const phoneRegex =
    /(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\d{2,4}[\s.-])\d{3,4}[\s.-]?\d{3,4}\b/g;
  text = text.replace(phoneRegex, (match) => {
    const digits = match.replace(/\D/g, "");
    // Avoid masking short date ranges like "2020 - 2024"
    if (digits.length < 9 || digits.length > 15) return match;
    if (/^(19|20)\d{2}[\s.-]+(19|20)\d{2}$/.test(match.trim())) return match;
    maskedPhone = true;
    return "[phone removed]";
  });
  if (maskedPhone) {
    flagSet.add("Contact details masked (phone)");
  }

  // 4. Personal profile URLs (LinkedIn, GitHub, portfolio links)
  const urlRegex =
    /(?:https?:\/\/[^\s,)]+|(?:www\.)?(?:linkedin|github|twitter|x|dribbble|behance)\.(?:com|io|net)\/[^\s,)]+)/gi;
  if (urlRegex.test(text)) {
    text = text.replace(urlRegex, "[profile link removed]");
    flagSet.add("Personal profile links masked");
  }

  // 5. Explicit address lines
  const addressRegex =
    /^(?:address|location|residence|home\s+address)\s*[:\-]\s*[^\n]+$/gim;
  if (addressRegex.test(text)) {
    text = text.replace(addressRegex, "Location: [address removed]");
    flagSet.add("Address or location line masked");
  }

  // 6. Photo / headshot references
  const photoRegex =
    /\b(?:photo(?:graph)?\s+attached|headshot(?:\s+included)?|profile\s+(?:photo|picture)|attached\s+(?:a\s+)?(?:photo|picture)|see\s+(?:attached\s+)?photo)\b/gi;
  if (photoRegex.test(text)) {
    text = text.replace(photoRegex, "[photo reference removed]");
    flagSet.add("Photo reference detected and removed");
  }

  // 7. Age, date of birth, marital status, gender, nationality labels
  const demographicLabelRegex =
    /\b(?:date\s+of\s+birth|d\.?o\.?b\.?|age|gender|sex|marital\s+status|nationality|religion|ethnicity|race|married|unmarried|single|divorced)\s*[:\-]\s*[^\n,;]+/gi;
  if (demographicLabelRegex.test(text)) {
    text = text.replace(demographicLabelRegex, "[personal detail removed]");
    flagSet.add("Demographic or personal status cue removed");
  }

  // Standalone age phrases like "28 years old" or "28-year-old"
  const agePhraseRegex = /\b(?:1[89]|[2-7]\d)[\s-]years?[\s-]old\b/gi;
  if (agePhraseRegex.test(text)) {
    text = text.replace(agePhraseRegex, "[age removed]");
    flagSet.add("Age reference removed");
  }

  // 8. Gendered pronouns
  const pronounRegex = /\b(?:he|him|his|she|her|hers|himself|herself)\b/gi;
  if (pronounRegex.test(text)) {
    text = text.replace(pronounRegex, "[pronoun]");
    flagSet.add("Gendered pronouns neutralized");
  }

  // 9. Honorifics (Mr., Mrs., Ms., Miss)
  const honorificRegex = /\b(?:Mr|Mrs|Ms|Miss)\.\s+[A-Z][a-z]+/g;
  if (honorificRegex.test(text)) {
    text = text.replace(honorificRegex, "[name removed]");
    flagSet.add("Gendered title removed");
  }

  return {
    sanitizedText: text.replace(/\n{3,}/g, "\n\n").trim(),
    flags: Array.from(flagSet),
  };
}
