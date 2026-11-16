/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: { sans: ['"Noto Sans KR"', '"Malgun Gothic"', 'system-ui', 'sans-serif'], mono: ['"JetBrains Mono"', 'Consolas', 'monospace'] },
      colors: {
        lab: { 50: '#eef6f2', 100: '#d5eadf', 200: '#a9d3bd', 500: '#2f7d5b', 600: '#1f6a4a', 700: '#165a3e', 800: '#0f4a33', 900: '#0b3a28' },
        ink: { 50: '#f6f8f7', 100: '#eceff0', 200: '#dde2e3', 300: '#c4cbcd', 400: '#949ea1', 500: '#6b7679', 600: '#4f595c', 700: '#384144', 800: '#252c2e', 900: '#161b1c' },
        accent: { blue: '#2563c9', orange: '#e2741d', red: '#c8372d', amber: '#d99a12' },
      },
    },
  },
  plugins: [],
};
