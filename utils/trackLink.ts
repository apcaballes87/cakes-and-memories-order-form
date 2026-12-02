import { supabase } from '../services/supabaseClient';

// "Track your cake": each order form has a secret link that opens My cakes & rewards on cakesandmemories.com
// (order-list dashboard, api/track.ts). After sign-in or sign-up, the order is saved to the customer's account.

/** sessionStorage key: the facebookU of the form this browser last opened (kept across a card payment). */
export const TRACK_FORM_KEY = 'cm-track-form';
// Straight to the website Rewards page (account.cakesandmemories.com); customers never see the staff dashboard address.
export const TRACK_BASE = 'https://account.cakesandmemories.com/pages/01a22636-5245-7fb9-8317-4b0e0ebba9e9?claim=';
const TRACK_TOKEN = /^[A-Za-z0-9_-]{24}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function trackUrl(token: unknown): string | null {
  return typeof token === 'string' && TRACK_TOKEN.test(token) ? `${TRACK_BASE}${token}` : null;
}

/** The form id to look up: the one the form page passed, or the one saved before a payment redirect. */
export function trackFormId(fromState: unknown): string | null {
  let id: unknown = fromState;
  if (typeof id !== 'string' || !UUID.test(id)) {
    try { id = sessionStorage.getItem(TRACK_FORM_KEY); } catch { id = null; }
  }
  return typeof id === 'string' && UUID.test(id) ? id : null;
}

/** The "Track your cake" link of the newest order sent from this form, or null. Never throws. */
export async function fetchTrackUrl(facebookU: string | null): Promise<string | null> {
  if (!facebookU) return null;
  try {
    const { data, error } = await supabase.rpc('order_form_track_token', { p_facebook_u: facebookU });
    return error ? null : trackUrl(data);
  } catch {
    return null;
  }
}
