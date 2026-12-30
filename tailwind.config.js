/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        space: 'var(--bg-space)',
        ink: 'var(--ink-primary)',
        biosphere: 'var(--sig-biosphere)',
        cryo: 'var(--sig-cryo)',
        thermal: 'var(--sig-thermal)',
        critical: 'var(--sig-critical)',
        carbon: 'var(--sig-carbon)',
      },
      fontFamily: {
        display: ['var(--font-display)'],
        body: ['var(--font-body)'],
        mono: ['var(--font-mono)'],
      },
    },
  },
  plugins: [],
};
