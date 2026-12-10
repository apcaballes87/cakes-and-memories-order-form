// Keeps what the customer typed on this device, so a refresh does not erase the order form.
// Text, choices and the map pin go to browser storage. Photos (File objects) go to IndexedDB.
// - A personal order link: localStorage, kept for 14 days on this device.
// - The regular form (one link for everyone, maybe a shared phone or shop computer): only for this browser tab
//   (sessionStorage and a per-tab key), so the next person never sees the last customer's details.
// Everything is cleared after a successful submission.
// Storage can fail (private mode, full disk, an in-app browser): then the form simply works as before.

const PREFIX = 'order-form-draft:v1:';
const DB_NAME = 'order-form-drafts';
const STORE = 'files';
export const DRAFT_MAX_AGE_MS = 14 * 24 * 3_600_000;
/** Photos above this total are not kept (the text still is). */
export const MAX_FILE_BYTES = 60 * 1024 * 1024;

export interface SavedFormDraft {
    v: 1;
    savedAt: number;
    values: Record<string, unknown>;
    deliveryCoordinates: { lat: number; lng: number } | null;
    addressSource: 'map' | 'manual';
}

export interface SavedFormFiles {
    products: File[][];
    payment: File | null;
    savedAt?: number;
}

export const draftKey = (linkKey: string) => `${PREFIX}${linkKey}`;
/** Regular-form keys start with this. */
export const REGULAR_FORM_KEY = 'default-user';
/** The regular form's photos are kept at most this long (the tab key makes them unreachable after the tab closes). */
const REGULAR_FILES_MAX_AGE_MS = 24 * 3_600_000;

const textStore = (linkKey: string): Storage => (linkKey.startsWith(REGULAR_FORM_KEY) ? sessionStorage : localStorage);

/** The regular form's key: one per browser tab. */
export function regularFormKey(): string {
    try {
        let tab = sessionStorage.getItem('order-form-tab');
        if (!tab) {
            tab = crypto.randomUUID();
            sessionStorage.setItem('order-form-tab', tab);
        }
        return `${REGULAR_FORM_KEY}:${tab}`;
    } catch {
        return `${REGULAR_FORM_KEY}:no-storage`;
    }
}

export function saveDraftText(linkKey: string, draft: Omit<SavedFormDraft, 'v' | 'savedAt'>, now = Date.now()): void {
    try {
        textStore(linkKey).setItem(draftKey(linkKey), JSON.stringify({ v: 1, savedAt: now, ...draft }));
    } catch { /* Storage full or blocked: the form still works. */ }
}

export function loadDraftText(linkKey: string, now = Date.now()): SavedFormDraft | null {
    try {
        const raw = textStore(linkKey).getItem(draftKey(linkKey));
        if (!raw) return null;
        const parsed = JSON.parse(raw) as SavedFormDraft;
        if (parsed?.v !== 1 || typeof parsed.savedAt !== 'number' || !parsed.values || typeof parsed.values !== 'object') return null;
        if (now - parsed.savedAt > DRAFT_MAX_AGE_MS) {
            textStore(linkKey).removeItem(draftKey(linkKey));
            return null;
        }
        return parsed;
    } catch {
        return null;
    }
}

const openDb = (): Promise<IDBDatabase | null> => new Promise((resolve) => {
    try {
        if (typeof indexedDB === 'undefined') { resolve(null); return; }
        const request = indexedDB.open(DB_NAME, 1);
        request.onupgradeneeded = () => { request.result.createObjectStore(STORE); };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
        request.onblocked = () => resolve(null);
    } catch {
        resolve(null);
    }
});

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest | null): Promise<T | null> {
    const db = await openDb();
    if (!db) return null;
    return new Promise((resolve) => {
        try {
            const transaction = db.transaction(STORE, mode);
            const request = run(transaction.objectStore(STORE));
            transaction.oncomplete = () => { db.close(); resolve(request ? (request.result as T) : null); };
            transaction.onerror = () => { db.close(); resolve(null); };
            transaction.onabort = () => { db.close(); resolve(null); };
        } catch {
            db.close();
            resolve(null);
        }
    });
}

export async function saveDraftFiles(linkKey: string, files: SavedFormFiles): Promise<void> {
    const total = files.products.flat().reduce((sum, file) => sum + file.size, 0) + (files.payment?.size ?? 0);
    if (total > MAX_FILE_BYTES) {
        await withStore('readwrite', (store) => store.delete(draftKey(linkKey)));
        return;
    }
    await withStore('readwrite', (store) => store.put({ ...files, savedAt: Date.now() }, draftKey(linkKey)));
}

export async function loadDraftFiles(linkKey: string): Promise<SavedFormFiles | null> {
    const files = await withStore<SavedFormFiles>('readonly', (store) => store.get(draftKey(linkKey)));
    if (!files || !Array.isArray(files.products)) return null;
    return files;
}

/** Removes photos of old drafts: regular-form tabs after a day, personal links after 14 days. */
export async function pruneDraftFiles(now = Date.now()): Promise<void> {
    const db = await openDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
        try {
            const transaction = db.transaction(STORE, 'readwrite');
            const request = transaction.objectStore(STORE).openCursor();
            request.onsuccess = () => {
                const cursor = request.result;
                if (!cursor) return;
                const key = String(cursor.key);
                const savedAt = (cursor.value as SavedFormFiles)?.savedAt ?? 0;
                const maxAge = key.startsWith(draftKey(REGULAR_FORM_KEY)) ? REGULAR_FILES_MAX_AGE_MS : DRAFT_MAX_AGE_MS;
                if (now - savedAt > maxAge) cursor.delete();
                cursor.continue();
            };
            transaction.oncomplete = () => { db.close(); resolve(); };
            transaction.onerror = () => { db.close(); resolve(); };
            transaction.onabort = () => { db.close(); resolve(); };
        } catch {
            db.close();
            resolve();
        }
    });
}

export async function clearDraft(linkKey: string): Promise<void> {
    try { textStore(linkKey).removeItem(draftKey(linkKey)); } catch { /* Nothing to clear. */ }
    await withStore('readwrite', (store) => store.delete(draftKey(linkKey)));
}

/** A short text that changes when the chosen photos change (so photos are only written again when needed). */
export const filesSignature = (files: SavedFormFiles): string => [
    ...files.products.map((list) => list.map((file) => `${file.name}:${file.size}:${file.lastModified}`).join('|')),
    files.payment ? `${files.payment.name}:${files.payment.size}:${files.payment.lastModified}` : '',
].join('||');
