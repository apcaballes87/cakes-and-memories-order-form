// Small rules for the Messenger prefill (the order form filled in from the chat).

const nameWords = (value: unknown): string[] =>
  String(value ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/).filter(Boolean);

/** Same name, ignoring case, accents and dots. */
export const sameText = (a: unknown, b: unknown): boolean => {
  const x = nameWords(a).join(' ');
  return x !== '' && x === nameWords(b).join(' ');
};

/** True when two names are one person: the same words, or the same first and last word. */
export const samePerson = (a: unknown, b: unknown): boolean => {
  const x = nameWords(a), y = nameWords(b);
  if (!x.length || !y.length) return false;
  if (x.join(' ') === y.join(' ')) return true;
  return x.length > 1 && y.length > 1 && x[0] === y[0] && x[x.length - 1] === y[y.length - 1];
};

const phoneKey = (value: unknown): string => String(value ?? '').replace(/\D/g, '').slice(-10);

/** A pickup draft: the form opens in Pickup mode. */
export const isPickupAddress = (value: unknown): boolean => /pick\s*-?\s*up/i.test(String(value ?? ''));

/**
 * The receiver the chat gave, when it is a different person from the orderer.
 * Before 2026-12-18 the form never showed it, so a surprise receiver from the chat was lost.
 */
export const prefilledReceiver = (data: Record<string, unknown>): { name: string; contact: string } | null => {
  const name = String(data.receiverName ?? '').trim();
  const contact = String(data.receiverContact ?? '').trim();
  if (!name && !contact) return null;
  if (name && (samePerson(name, data.Name) || samePerson(name, data.facebookname))) return null;
  if (contact && phoneKey(contact) && phoneKey(contact) === phoneKey(data.contact)) return null;
  return { name, contact };
};
