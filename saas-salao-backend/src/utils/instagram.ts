// Accepts "@studio", "studio" or a pasted profile URL and returns the bare
// handle; '' for empty, null when it can't be an Instagram handle.
export const INSTAGRAM_REGEX = /^[A-Za-z0-9._]{1,30}$/;

export const normalizarInstagram = (valor: unknown): string | null => {
  const texto = typeof valor === 'string' ? valor.trim() : '';
  const handle = texto
    .replace(/^https?:\/\/(www\.)?instagram\.com\//i, '')
    .replace(/^@/, '')
    .replace(/[/?#].*$/, '');
  if (!handle) return '';
  return INSTAGRAM_REGEX.test(handle) ? handle : null;
};
