import type { QueuedResume } from "@/lib/types";

export const SAMPLE_ROLE_DOMAIN = "Software Engineering";

export const SAMPLE_JOB_DESCRIPTION = `We are hiring a Full-Stack Software Engineer to build and maintain our core customer web platform.

What you will work on:
- Build fast, accessible web interfaces with React, Next.js, and TypeScript
- Design clean backend APIs using Node.js and PostgreSQL
- Collaborate closely with product designers on responsive UI and performance
- Write automated tests and participate in thoughtful code reviews
- Deploy and monitor services on AWS or Vercel with CI/CD pipelines

What we are looking for:
- Bachelor's degree in Computer Science, Engineering, or equivalent practical experience
- 3+ years of professional experience shipping production web applications
- Strong hands-on experience with TypeScript, React, Next.js, SQL/PostgreSQL, and REST APIs
- Familiarity with Docker, Git, automated testing (Jest/Playwright), and Tailwind CSS
- Nice to have: GraphQL, Redis, or cloud infrastructure experience`;

export const SAMPLE_RESUMES: QueuedResume[] = [
  {
    id: "sample-1",
    name: "sample_fullstack_senior.txt",
    size: 1420,
    ext: "txt",
    preloadedText: `Jordan Taylor
jordan.taylor@example.com | +1 555-234-8891
LinkedIn: https://linkedin.com/in/jordantaylor
Photo attached

Summary
Full-stack engineer with 5 years of experience building customer-facing web applications. She enjoys mentoring teammates and shipping reliable software.

Experience
Senior Software Engineer — Northstar Health (2022–Present)
- Built patient scheduling workflows with Next.js, React, TypeScript, and Tailwind CSS
- Designed REST APIs in Node.js backed by PostgreSQL and Redis caching
- Cut median page load time by 42% and set up Playwright end-to-end testing in CI/CD
- Deployed services across Vercel and AWS ECS using Docker

Software Engineer — Clearline Systems (2020–2022)
- Developed internal reporting dashboards in React and TypeScript
- Collaborated with design and product teams across agile sprints using Git

Education
B.S. in Computer Science — State University (2019)

Skills
TypeScript, JavaScript, React, Next.js, Node.js, PostgreSQL, SQL, Redis, Tailwind CSS, Docker, AWS, Vercel, Git, Jest, Playwright, REST APIs, CI/CD`,
  },
  {
    id: "sample-2",
    name: "sample_frontend_mid.txt",
    size: 1080,
    ext: "txt",
    preloadedText: `Alex Rivera
alex.rivera@example.com
Marital Status: Single

Summary
Frontend developer with 3 years of experience focused on design systems and responsive web apps. He cares deeply about clean UX and web accessibility.

Experience
Frontend Developer — Brightleaf Media (2022–Present)
- Rebuilt editorial platform in React, Next.js, TypeScript, and Tailwind CSS
- Built reusable accessible UI components and reduced CSS bundle size by 30%
- Added unit tests with Jest and worked closely with product designers

Junior Web Developer — Harbor Digital (2021–2022)
- Implemented responsive landing pages and integrated REST APIs
- Maintained Git workflows and reviewed teammate pull requests

Education
B.A. in Information Systems — Metro College (2020)

Skills
React, Next.js, TypeScript, JavaScript, Tailwind CSS, HTML, CSS, REST APIs, Git, Jest, Figma`,
  },
  {
    id: "sample-3",
    name: "sample_data_analyst.txt",
    size: 860,
    ext: "txt",
    preloadedText: `Sam Patel
s.patel@example.com | (555) 780-1122
Age: 29

Summary
Business analyst transitioning toward software development with strong spreadsheet and SQL reporting experience.

Experience
Data Analyst — Crestview Retail (2021–Present)
- Maintained sales reporting pipelines using SQL and Python scripts
- Built executive dashboards in Tableau and Excel
- Partnered with operations managers to forecast quarterly inventory

Education
B.Sc. in Economics — Valley University (2018)

Skills
SQL, Python, Tableau, Excel, Power BI, Statistics, Git`,
  },
];
