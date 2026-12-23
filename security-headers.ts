/**
 * Everything is same-origin, and `connect-src 'self'` backs the promise that PDFs never leave
 * the browser. PDFium needs 'wasm-unsafe-eval' to compile; it does not allow JavaScript eval().
 */
const CSP_DIRECTIVES = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' blob: data:",
  "connect-src 'self'",
  "worker-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
];

export const META_CSP = CSP_DIRECTIVES.join('; ');

export const SECURITY_HEADERS: Record<string, string> = {
  // frame-ancestors is only honoured in a real header, not in a <meta> tag.
  'Content-Security-Policy': [...CSP_DIRECTIVES, "frame-ancestors 'none'"].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};
