/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        // Public salão page palette, as CSS variables so a salão with its own
        // brand (config/marcas.ts) can swap it without touching the markup.
        pp: {
          'fundo': 'rgb(var(--pp-fundo) / <alpha-value>)',
          'fundo-alt': 'rgb(var(--pp-fundo-alt) / <alpha-value>)',
          'tinta': 'rgb(var(--pp-tinta) / <alpha-value>)',
          'tinta-hover': 'rgb(var(--pp-tinta-hover) / <alpha-value>)',
          'suave': 'rgb(var(--pp-suave) / <alpha-value>)',
          'detalhe': 'rgb(var(--pp-detalhe) / <alpha-value>)',
          'divisor': 'rgb(var(--pp-divisor) / <alpha-value>)',
          'borda': 'rgb(var(--pp-borda) / <alpha-value>)',
          'aberto': 'rgb(var(--pp-aberto) / <alpha-value>)',
        },
      },
    },
  },
  plugins: [],
};
