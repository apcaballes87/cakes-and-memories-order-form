/**
 * The address page link the Messenger bot sends is orderformcebu.cakesandmemories.com/address/<psid> (Alan 2026-12-15),
 * but the app routes by hash (#/address/<psid>). This turns the path into the hash route before the app starts.
 */
export function addressHashFor(pathname: string, hash: string): string | null {
    if (hash && hash !== '#' && hash !== '#/') return null;
    const match = /^\/address\/([0-9]{6,25})\/?$/.exec(pathname);
    return match ? `/#/address/${match[1]}` : null;
}
