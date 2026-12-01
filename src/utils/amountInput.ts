/**
 * Reads a typed amount. "1,200" and "1,200.50" use commas for thousands; "2,5" uses a decimal comma.
 * Returns NaN when the text is not a clear number.
 */
export function parseAmountInput(raw: string): number {
  const text = raw.trim();
  if (/^-?\d{1,3}(,\d{3})+(\.\d*)?$/.test(text)) return Number(text.replace(/,/g, ''));
  if (/^-?\d+,\d{1,2}$/.test(text)) return Number(text.replace(',', '.'));
  if (/^-?(\d+\.?\d*|\.\d+)$/.test(text)) return Number(text);
  return NaN;
}
