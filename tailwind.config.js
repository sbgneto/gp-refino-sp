/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: [
    "./index.html",
    "./index.tsx",
    "./App.tsx",
    "./components/**/*.{ts,tsx}",
    "./utils/**/*.{ts,tsx}",
    "./services/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        petrobras: {
          green: '#007f3f',
          yellow: '#ffc632',
          white: '#ffffff',
        }
      }
    },
  },
  plugins: [],
}

