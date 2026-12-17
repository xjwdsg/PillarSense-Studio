/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{vue,js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        studio: {
          bg: '#0d1117',
          panel: '#161b22',
          elevated: '#1c2330',
          border: '#2b3445',
          accent: '#38bdf8',
          accentHover: '#0ea5e9',
          text: '#e6edf3',
          muted: '#8b949e'
        }
      },
      fontFamily: {
        mono: ['JetBrains Mono', 'Fira Code', 'Consolas', 'monospace']
      }
    }
  },
  plugins: []
}
