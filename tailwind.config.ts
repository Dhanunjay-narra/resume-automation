import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        canvas: "#F5EDE4",
        surface: "#FCF8F3",
        subtle: "#EDE2D5",
        hairline: "#E2D5C5",
        ink: "#3B2B20",
        muted: "#705E50",
        "quiet-ink": "#948171",
        accent: {
          DEFAULT: "#6B4F3A",
          hover: "#553E2D",
        },
        espresso: {
          DEFAULT: "#4D3C2F",
          hover: "#3E3025",
          text: "#F3EAE0",
          muted: "#C8B8A6",
        },
        sage: {
          DEFAULT: "#E9F0E7",
          ink: "#2F5E41",
          border: "#CBDAC7",
          bar: "#497A5A",
        },
        coral: {
          DEFAULT: "#F7E6E2",
          ink: "#8F3F34",
          border: "#E9CAC2",
          bar: "#AD5C50",
        },
        amber: {
          soft: "#F3E6D1",
          ink: "#7A5729",
          border: "#E1CCA9",
        },
      },
      fontFamily: {
        sans: ["var(--font-inter)", "Inter", "ui-sans-serif", "system-ui", "sans-serif"],
        serif: ["var(--font-fraunces)", "Georgia", "ui-serif", "serif"],
      },
    },
  },
  plugins: [],
};

export default config;
