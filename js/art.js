// Pictogrammes dessinés pour le jeu (SVG fixes, aucune donnée extérieure).

const svg = (body) => `<svg viewBox="0 0 32 32" aria-hidden="true" focusable="false">${body}</svg>`;

export const UNIT_ART = {
  inf: svg(`
    <path d="M10 9a6 6 0 0 1 12 0v1H10z"/>
    <circle cx="16" cy="12" r="3.2"/>
    <path d="M10 30l2-8-1-5q5-3 10 0l-1 5 2 8h-4l-2-6-2 6z"/>
    <path d="M6 24l18-13 1.6 2.2L7.6 26.2z"/>`),
  recon: svg(`
    <path d="M3 22v-6l5-1 3-6h10l2 6 6 2v5h-3a4 4 0 0 0-8 0h-4a4 4 0 0 0-8 0z"/>
    <circle cx="10" cy="23" r="3"/><circle cx="22" cy="23" r="3"/>
    <path d="M15 9V4h2v5z"/>`),
  tank: svg(`
    <path d="M10 15l2-6h9l2 6z"/><path d="M21 10h10v2.6H22z"/>
    <path d="M4 16h24l2 4H2z"/>
    <path d="M5 21h22a4 4 0 0 1 0 8H5a4 4 0 0 1 0-8zm2 2.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm9 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm9 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z" fill-rule="evenodd"/>`),
  arty: svg(`
    <path d="M10 18L27 3l3 3.4L15 22z"/>
    <path d="M3 29l9-10 5 4-3 3z"/>
    <path d="M15 17a7 7 0 1 1 0 14 7 7 0 0 1 0-14zm0 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z" fill-rule="evenodd"/>`),
};

export const TERRAIN_ART = {
  '.': '',
  f: svg('<path d="M10 4l7 12h-4l5 8h-6.5v5h-3v-5H2l5-8H3zM23 10l6 10h-3l4 6h-5.5v4h-3v-4H17l4-6h-3z"/>'),
  c: svg('<path d="M3 29V14h8V5h10v12h8v12zm4-11v3h3v-3zm0 6v3h3v-3zm8-15v3h3V9zm0 6v3h3v-3zm0 6v3h3v-3zm8 0v3h3v-3z" fill-rule="evenodd"/>'),
  m: svg('<path d="M1 28L12 7l6 10 3-4 10 15zM12 7l-3.5 7 3-1.5 2 2 2-2z"/>'),
  w: svg('<path d="M2 10q3.5-4 7 0t7 0 7 0 7 0v3q-3.500 4-7 0t-7 0-7 0-7 0zm0 10q3.500-4 7 0t7 0 7 0 7 0v3q-3.500 4-7 0t-7 0-7 0-7 0z"/>'),
  H: svg('<path d="M7 3h2.500v2H27l-4 6 4 6H9.500v12H7z"/>'),
  // Dépôt : caisses empilées. Base avancée : tente de commandement et son fanion.
  D: svg('<path d="M3 17h12v12H3zm14 0h12v12H17zM10 4h12v12H10zm3 3v2.5h6V7zM6 20v2.5h6V20zm14 0v2.5h6V20z" fill-rule="evenodd"/>'),
  B: svg('<path d="M15 3h2v2l8 1.5-8 2.5v3l13 17h-8l-6-9-6 9H2l13-17z"/>'),
};
