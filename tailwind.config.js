/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        sticky: {
          yellow: '#FCDD8C',
          green: '#B8E5B0',
          blue: '#A8D5F0',
          pink: '#F5B8C8',
          purple: '#D4B8E5',
          orange: '#F5C58C',
        },
      },
      fontFamily: {
        sans: ['ui-sans-serif', 'system-ui', '-apple-system', 'sans-serif'],
      },
    },
  },
  plugins: [],
}
