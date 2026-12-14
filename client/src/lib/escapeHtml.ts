/**
 * Escapa caracteres especiales HTML para evitar Stored XSS al renderizar cadenas dinámicas dentro de innerHTML.
 */
export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Permite únicamente rutas locales o URLs seguras (http/https/data:image) en atributos src.
 */
export function escapeSafeSrc(url: unknown): string {
  const s = String(url ?? "").trim();
  if (!s) return "";
  if (
    s.startsWith("data:image/") ||
    s.startsWith("https://") ||
    s.startsWith("http://") ||
    s.startsWith("/")
  ) {
    return escapeHtml(s);
  }
  return "";
}
