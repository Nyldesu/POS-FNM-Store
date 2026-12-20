export const money = (cents: number) =>
  (cents < 0 ? '−' : '') + '$' + (Math.abs(cents) / 100).toLocaleString('en-SG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "12.5" → 1250. Returns NaN for anything else. */
export const toCents = (s: string) => (/^\d+(\.\d{0,2})?$/.test(s.trim()) ? Math.round(parseFloat(s) * 100) : NaN);

export const time = (iso: string) => new Date(iso).toLocaleTimeString('en-SG', { hour: '2-digit', minute: '2-digit' });
export const dateTime = (iso: string) => new Date(iso).toLocaleString('en-SG', { dateStyle: 'medium', timeStyle: 'short' });

export const METHOD_LABEL: Record<string, string> = { CASH: 'Cash', CARD: 'Card', PAYNOW: 'PayNow', NETS_QR: 'NETS QR', OTHER: 'Other' };
