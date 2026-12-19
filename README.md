# Resume Automation

A calm, minimal web workspace for blind resume screening and candidate ranking built with **Next.js (App Router)**, **Tailwind CSS**, **Framer Motion**, and a **Vercel Serverless API route**.

Deploys as a single Vercel project with no separate backend.

## Features

- **Minimal single-column workspace** — paste a job description, select a role domain, and drop resumes in PDF, DOCX, or TXT format.
- **Client-side document parsing** — PDF (`pdfjs-dist` with CDN worker), DOCX (`mammoth` browser bundle), and TXT (`FileReader`) are parsed entirely inside the browser, avoiding serverless crashes and native `canvas` dependencies.
- **Blind screening & PII masking** — candidate names, emails, phone numbers, profile links, addresses, photo references, age/demographic cues, and gendered pronouns are stripped before scoring.
- **Structured Gemini evaluation (`/api/evaluate`)** — evaluates one resume per request (keeping well inside Vercel's 10s free-tier timeout) across three dimensions:
  - **Education** (0.0 – 1.0)
  - **Skills** (0.0 – 1.0)
  - **Experience** (0.0 – 1.0)
  - **Final Score** = equal average scaled to `0–100%`
- **Graceful demo mode** — if `GEMINI_API_KEY` is not set, a transparent demo evaluator scores resumes locally using JD overlap so the interface can still be explored immediately.
- **Ranked inbox & reading pane** — sort candidates by score, filter by status (`All`, `Shortlisted`, `Rejected`) or minimum score, inspect strengths/gaps/fairness notes in a slide-over drawer, and export to CSV. Each page load starts fresh and clears previous session results.

## Local Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env.local` and add your Google Gemini API key:
   ```bash
   cp .env.example .env.local
   ```
   ```env
   GEMINI_API_KEY=your_key_here
   ```
3. Start the dev server:
   ```bash
   npm run dev
   ```
4. Open [http://localhost:3000](http://localhost:3000).

## Deploy to Vercel

1. Push this repository to GitHub.
2. Import the project into Vercel (or run `vercel --prod --yes`).
3. Add `GEMINI_API_KEY` in **Vercel Dashboard → Project Settings → Environment Variables**.
4. Redeploy so the live API route picks up the key.

## Project Structure

```
src/
├── app/
│   ├── api/evaluate/route.ts   # Blind PII masking + Gemini structured evaluator
│   ├── globals.css
│   ├── layout.tsx
│   └── page.tsx
├── components/
│   ├── CandidateDrawer.tsx     # Slide-over reading pane
│   ├── CandidateList.tsx       # Ranked inbox with filters & CSV export
│   ├── ResumeDropzone.tsx      # Multi-file PDF/DOCX/TXT uploader
│   └── WorkspaceClient.tsx     # Main single-column workspace
├── lib/
│   ├── csv.ts                  # CSV export helper
│   ├── fileParser.ts           # Browser-only PDF, DOCX, TXT extraction
│   ├── pii.ts                  # Pre-evaluation PII & pronoun masking
│   ├── sampleData.ts           # Optional sample JD + resumes
│   └── types.ts
└── types/
    └── mammoth.d.ts
```
