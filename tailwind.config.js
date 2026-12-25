/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#eef6ff',
          100: '#d9eaff',
          200: '#bcdaff',
          300: '#8ec2ff',
          400: '#59a1ff',
          500: '#327dff',
          600: '#1c5ef5',
          700: '#164ae1',
          800: '#183db6',
          900: '#1a378f',
        },
      },
    },
  },
  plugins: [],
}
