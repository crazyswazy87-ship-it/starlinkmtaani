import type { Config } from "tailwindcss";
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: { extend: { colors: { accent: "var(--accent)", accent2: "var(--accent-2)", dim: "var(--text-dim)" } } },
} satisfies Config;
