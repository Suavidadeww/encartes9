/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: '#B7FF00',
        ink: '#111318',
        paper: '#FFFFFF',
        ice: '#F2F3F0',
        muted: '#59616F',
        'muted-inverse': '#C8CDD5',
      },
      fontFamily: { sans: ['Inter Variable', 'Inter', 'system-ui', 'sans-serif'] },
      borderRadius: { panel: '1rem' },
      boxShadow: { panel: '0 12px 32px rgb(17 19 24 / 0.08)' },
      spacing: { gutter: 'clamp(1rem, 4vw, 2rem)' },
    },
  },
}
