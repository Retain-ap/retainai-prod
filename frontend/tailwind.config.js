/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./src/**/*.{js,jsx,ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // Values live in src/tokens.css.
        page: "var(--ui-page)",
        field: "var(--ui-field)",
        line: "var(--ui-line)",
        ink: "var(--ui-ink)",
        "ink-2": "var(--ui-ink-2)",
        action: "var(--ui-action)",
      },
    },
  },
  plugins: [],
};
