/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        paper: {
          50: 'var(--color-paper-50)',
          100: 'var(--color-paper-100)',
          200: 'var(--color-paper-200)',
          300: 'var(--color-paper-300)',
        },
        ink: {
          900: 'var(--color-ink-900)',
          700: 'var(--color-ink-700)',
          600: 'var(--color-ink-600)',
          500: 'var(--color-ink-500)',
          400: 'var(--color-ink-400)',
        },
        copper: {
          500: '#A65D2E',
          600: '#8B4B22',
          400: '#C88A4B',
          100: '#F5E6D3',
        },
        pine: {
          700: '#234239',
          600: '#2D5448',
          100: '#E2EEE9',
        },
      },
      fontFamily: {
        serif: ['"Fraunces"', 'Georgia', 'serif'],
        sans: ['"Plus Jakarta Sans"', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'monospace'],
      },
      boxShadow: {
        editorial: '0 10px 30px -12px rgba(35, 28, 22, 0.14)',
        card: '0 2px 12px -2px rgba(35, 28, 22, 0.08)',
      },
    },
  },
  plugins: [],
};
