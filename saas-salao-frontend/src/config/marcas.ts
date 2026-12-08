import { CSSProperties } from 'react';

// Visual identity for the public salão page (/s/:slug) and the salão
// showcase on the landing page. Every salão gets the default editorial
// "atelier" look; a salão that handed over its own brand kit gets an entry
// in MARCAS, keyed by slug, so its colors, type and logo files apply only
// to its own pages. Brand assets live in public/marcas/<slug>/.

type Token = 'fundo' | 'fundo-alt' | 'tinta' | 'tinta-hover' | 'suave' | 'detalhe' | 'divisor' | 'borda' | 'aberto';

export interface Marca {
  // Hex colors behind the tailwind `pp-*` palette (tailwind.config.js).
  cores: Record<Token, string>;
  fontes: {
    titulo: string; // CSS font-family for display headings
    texto: string; // CSS font-family for body copy
    // Service names, prices, hours and contact details; the display face
    // unless set. italico: false for faces with no italic, so the salão's
    // short frase isn't slanted artificially.
    info?: string;
    italico?: boolean;
    css: string; // stylesheet URL or inline @font-face rules
  };
  // Closed logo artwork (never retyped). Light-on-dark versions, since the
  // hero, footer and showcase all sit on the brand's darkest color.
  logos?: {
    horizontal: string;
    vertical: string;
    simbolo: string; // the symbol alone, for small spaces like the nav
  };
  descritor?: string; // the brand's tagline as printed under its logo
}

export const MARCA_PADRAO: Marca = {
  cores: {
    fundo: '#f7f3ee',
    'fundo-alt': '#efe9e1',
    tinta: '#1c1a17',
    'tinta-hover': '#3a352f',
    suave: '#8a8178',
    detalhe: '#c9bfb3',
    divisor: '#d9d0c4',
    borda: '#e4ddd3',
    aberto: '#9bb895',
  },
  fontes: {
    titulo: "'Cormorant Garamond', Georgia, serif",
    texto: "'Jost', ui-sans-serif, system-ui, sans-serif",
    css: 'https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,400;0,500;1,400&family=Jost:wght@300;400;500&display=swap',
  },
};

// Nosso Ritual's brand manual (Manual de Identidade Visual, 2026): marrom
// profundo and areia carry the page, terra amazônica supports, ouro velho
// is kept for the mark and small accents. Romaken for short titles, Poppins
// for reading text.
const NOSSO_RITUAL: Marca = {
  cores: {
    fundo: '#fbf4e8',
    'fundo-alt': '#f6e3c3',
    tinta: '#261a16',
    'tinta-hover': '#3b2a24',
    suave: '#7c493b',
    detalhe: '#b77927',
    divisor: '#e2c69c',
    borda: '#eddcc0',
    aberto: '#fcd79e',
  },
  fontes: {
    titulo: "'Romaken', Georgia, serif",
    texto: "'Poppins', ui-sans-serif, system-ui, sans-serif",
    // The manual keeps Romaken to short titles; service info reads in Poppins.
    info: "'Poppins', ui-sans-serif, system-ui, sans-serif",
    italico: false,
    css: `
      @font-face { font-family: 'Romaken'; src: url('/marcas/nosso-ritual/romaken.woff2') format('woff2'); font-display: swap; }
      @font-face { font-family: 'Poppins'; src: url('/marcas/nosso-ritual/poppins-regular.woff2') format('woff2'); font-weight: 400; font-display: swap; }
    `,
  },
  logos: {
    horizontal: '/marcas/nosso-ritual/logo-horizontal.png',
    vertical: '/marcas/nosso-ritual/logo-vertical.png',
    simbolo: '/marcas/nosso-ritual/simbolo.png',
  },
  descritor: 'Beleza & autocuidado',
};

const MARCAS: Record<string, Marca> = {
  'nosso-ritual': NOSSO_RITUAL,
};

export function marcaDoSalao(slug: string | undefined): Marca {
  return (slug && MARCAS[slug.toLowerCase()]) || MARCA_PADRAO;
}

function canais(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
}

// Style for the element wrapping a branded area: sets the pp-* palette
// variables (as "r g b" so tailwind's /opacity modifiers keep working), the
// two font variables, and the body font.
export function estiloMarca(marca: Marca): CSSProperties {
  const vars = Object.fromEntries(Object.entries(marca.cores).map(([k, v]) => [`--pp-${k}`, canais(v)]));
  return {
    ...vars,
    '--pp-fonte-titulo': marca.fontes.titulo,
    '--pp-fonte-texto': marca.fontes.texto,
    '--pp-fonte-info': marca.fontes.info ?? marca.fontes.titulo,
    '--pp-estilo-frase': marca.fontes.italico === false ? 'normal' : 'italic',
    fontFamily: marca.fontes.texto,
  } as CSSProperties;
}

// Loads a brand's fonts once per document, whichever page asks first.
export function carregarFontes(marca: Marca) {
  const { css } = marca.fontes;
  let hash = 0;
  for (let i = 0; i < css.length; i++) hash = (hash * 31 + css.charCodeAt(i)) | 0;
  const id = `fontes-${(hash >>> 0).toString(36)}`;
  if (document.getElementById(id)) return;
  if (css.startsWith('http')) {
    const link = document.createElement('link');
    link.id = id;
    link.rel = 'stylesheet';
    link.href = css;
    document.head.appendChild(link);
  } else {
    const style = document.createElement('style');
    style.id = id;
    style.textContent = css;
    document.head.appendChild(style);
  }
}
