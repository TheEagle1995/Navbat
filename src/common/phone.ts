/** Normalizes Uzbek phone numbers to +998XXXXXXXXX, or returns null when invalid. */
export function normalizePhone(input: string | null | undefined): string | null {
  if (!input) return null;
  let d = input.replace(/\D/g, '');
  if (d.length === 9) d = '998' + d;
  if (d.length === 12 && d.startsWith('998')) return '+' + d;
  return null;
}
