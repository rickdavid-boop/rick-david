export const naira = (kobo: number) =>
  `₦${(kobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function maskName(fullName: string): string {
  return fullName
    .split(/\s+/)
    .filter(Boolean)
    .map((p, i) => (i === 0 ? p : `${p[0]}${'*'.repeat(Math.max(2, p.length - 1))}`))
    .join(' ');
}

export const maskPhone = (phone: string) => (phone.length > 7 ? `${phone.slice(0, 4)}***${phone.slice(-4)}` : '***');

/** Normalise Nigerian phone numbers to 11-digit local format (080...). */
export function normalizePhone(input: string): string {
  const digits = input.replace(/\D/g, '');
  if (digits.startsWith('234') && digits.length === 13) return `0${digits.slice(3)}`;
  if (digits.length === 10 && !digits.startsWith('0')) return `0${digits}`;
  return digits;
}
