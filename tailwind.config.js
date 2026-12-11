/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      screens: {
        // Phones held in landscape, and other short windows.
        short: { raw: '(max-height: 520px)' },
      },
      fontFamily: {
        display: ['"Arial Narrow"', 'Arial', 'sans-serif'],
        mono: ['"Courier New"', 'monospace'],
      },
    },
  },
  plugins: [],
};
