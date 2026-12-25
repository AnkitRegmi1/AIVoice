import type { Config } from "tailwindcss";

/** Design tokens. What each one is for is in docs/DESIGN.md. */
const config: Config = {
  content: ["./app/**/*.tsx", "./components/**/*.tsx", "./features/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: "#f5f7f6",
        surface: "#ffffff",
        line: "#e1e6e3",
        control: "#84928b",
        ink: "#17211d",
        muted: "#5b6761",
        accent: { DEFAULT: "#0b7a5c", dark: "#075e46", soft: "#e4f2ec" },
        google: { DEFAULT: "#35588f", soft: "#e9eff8" },
        warn: { DEFAULT: "#855000", soft: "#fcf1da" },
        danger: { DEFAULT: "#a92329", soft: "#fcebeb" },
      },
      fontFamily: { sans: ["var(--font-sans)", "system-ui", "sans-serif"] },
      fontSize: {
        stat: ["1.625rem", { lineHeight: "2rem", fontWeight: "600", letterSpacing: "-0.01em" }],
        title: ["1.375rem", { lineHeight: "1.75rem", fontWeight: "600", letterSpacing: "-0.01em" }],
        section: ["0.9375rem", { lineHeight: "1.375rem", fontWeight: "600" }],
        body: ["0.875rem", { lineHeight: "1.25rem" }],
        small: ["0.8125rem", { lineHeight: "1.125rem" }],
      },
      borderRadius: { control: "8px", panel: "12px" },
      boxShadow: { float: "0 8px 28px rgba(23, 33, 29, 0.16)" },
    },
  },
  plugins: [],
};
export default config;
