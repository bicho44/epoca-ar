/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        paper: {
          50: '#FCF9F3',
          100: '#F6F1E7',
          200: '#EFE6D5',
          300: '#DFD4C1',
        },
        ink: {
          900: '#231C16',
          700: '#453A30',
          500: '#6B5E50',
          400: '#8F8070',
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
        serif: ['"Cormorant Garamond"', 'Georgia', 'serif'],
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
