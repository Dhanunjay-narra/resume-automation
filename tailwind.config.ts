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
        canvas: "#FAF9F6",
        surface: "#FFFFFF",
        subtle: "#F3F1EC",
        hairline: "#E8E6E1",
        ink: "#1F1F1F",
        muted: "#6B6A67",
        "quiet-ink": "#8E8C87",
        sage: {
          DEFAULT: "#EBF3EE",
          ink: "#2E6B47",
          border: "#D2E3D8",
          bar: "#3D7D57",
        },
        coral: {
          DEFAULT: "#FCEEEE",
          ink: "#9B3B3B",
          border: "#F1D4D4",
          bar: "#B55151",
        },
        amber: {
          soft: "#F7F2E6",
          ink: "#7C5E26",
          border: "#EAE0C8",
        },
      },
      fontFamily: {
        sans: ["var(--font-inter)", "Inter", "ui-sans-serif", "system-ui", "sans-serif"],
      },
    },
  },
  plugins: [],
};

export default config;
