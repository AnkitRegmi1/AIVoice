import type { Config } from "tailwindcss";

/** Design tokens. What each one is for is in docs/DESIGN.md. */
const config: Config = {
  content: ["./app/**/*.tsx", "./components/**/*.tsx", "./features/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: "#f4f4f4",
        surface: "#ffffff",
        line: "#e9e9e9",
        control: "#929292",
        ink: "#141414",
        muted: "#666666",
        accent: { DEFAULT: "#0b7a5c", dark: "#075e46", soft: "#e4f2ec" },
        google: { DEFAULT: "#35588f", soft: "#e9eff8" },
        warn: { DEFAULT: "#855000", soft: "#fcf1da" },
        danger: { DEFAULT: "#a92329", soft: "#fcebeb" },
        coral: { DEFAULT: "#ff9f7d", line: "#e0713f", dark: "#a5401d" },
        sky: "#86bdea",
        jade: "#45ab88",
      },
      fontFamily: { sans: ["var(--font-sans)", "system-ui", "sans-serif"] },
      fontSize: {
        stat: ["1.25rem", { lineHeight: "1.75rem", fontWeight: "600", letterSpacing: "-0.015em" }],
        title: ["1.0625rem", { lineHeight: "1.5rem", fontWeight: "500", letterSpacing: "-0.01em" }],
        section: ["0.9375rem", { lineHeight: "1.375rem", fontWeight: "500", letterSpacing: "-0.005em" }],
        body: ["0.8125rem", { lineHeight: "1.25rem" }],
        small: ["0.75rem", { lineHeight: "1.125rem" }],
      },
      borderRadius: { control: "8px", panel: "16px" },
      boxShadow: {
        card: "0 1px 2px rgba(20, 20, 20, 0.04)",
        float: "0 8px 28px rgba(20, 20, 20, 0.16)",
      },
    },
  },
  plugins: [],
};
export default config;
