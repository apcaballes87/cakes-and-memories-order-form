import React from 'react';
import { MapPin } from 'lucide-react';

export interface SavedAddress {
    address: string;
    lat: number | null;
    lng: number | null;
}

export interface SavedDetails {
    names: string[];
    phones: string[];
    addresses: SavedAddress[];
}

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Checks the shape of order_form_saved_details. Anything unexpected becomes an empty list. */
export const parseSavedDetails = (value: unknown): SavedDetails | null => {
    if (!value || typeof value !== 'object') return null;
    const raw = value as Record<string, unknown>;
    const strings = (list: unknown) => (Array.isArray(list) ? list : [])
        .filter((item): item is string => typeof item === 'string' && item.trim() !== '')
        .map((item) => item.trim());
    const addresses = (Array.isArray(raw.addresses) ? raw.addresses : [])
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
        .filter((item) => typeof item.address === 'string' && item.address.trim() !== '')
        .map((item) => {
            const hasPin = isFiniteNumber(item.lat) && isFiniteNumber(item.lng);
            return {
                address: (item.address as string).trim(),
                lat: hasPin ? item.lat as number : null,
                lng: hasPin ? item.lng as number : null,
            };
        });
    const details = { names: strings(raw.names), phones: strings(raw.phones), addresses };
    return details.names.length || details.phones.length || details.addresses.length ? details : null;
};

const same = (a: string, b: string) => a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase();

interface SavedChipsProps {
    label: string;
    options: string[];
    value: string;
    onPick: (option: string) => void;
    format?: (option: string) => string;
}

/** Small buttons with the customer's saved names or numbers. Hidden when the only option is already filled in. */
export const SavedChips = ({ label, options, value, onPick, format = (option) => option }: SavedChipsProps): React.JSX.Element | null => {
    if (options.length === 0) return null;
    if (options.length === 1 && same(format(options[0]), value || '')) return null;

    return (
        <div className="-mt-2 mb-4" role="group" aria-label={label}>
            <p className="text-xs font-medium text-gray-600 mb-1">{label}</p>
            <div className="flex flex-wrap gap-2">
                {options.map((option) => {
                    const shown = format(option);
                    const selected = same(shown, value || '');
                    return (
                        <button
                            key={option}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => onPick(option)}
                            className={`px-3 py-1.5 rounded-full border text-sm transition-colors ${
                                selected
                                    ? 'bg-primary text-white border-primary'
                                    : 'bg-white text-gray-800 border-primaryLight hover:bg-pink-50'
                            }`}
                        >
                            {shown}
                        </button>
                    );
                })}
            </div>
        </div>
    );
};

interface SavedAddressListProps {
    addresses: SavedAddress[];
    value: string;
    onPick: (address: SavedAddress) => void;
}

/** The customer's saved delivery addresses. Tapping one fills the address (and its pin, when known). */
export const SavedAddressList = ({ addresses, value, onPick }: SavedAddressListProps): React.JSX.Element | null => {
    if (addresses.length === 0) return null;

    return (
        <div className="mb-4" role="group" aria-label="Your saved addresses">
            <p className="text-sm font-medium text-gray-700 mb-1">Your saved addresses</p>
            <p className="text-xs text-gray-500 mb-2">Tap one to use it, or enter a new address above.</p>
            <div className="space-y-2">
                {addresses.map((item) => {
                    const selected = same(item.address, value || '');
                    const pinned = item.lat !== null && item.lng !== null;
                    return (
                        <button
                            key={item.address}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => onPick(item)}
                            className={`w-full text-left px-4 py-3 rounded-2xl border text-sm transition-colors flex items-start gap-2 ${
                                selected
                                    ? 'bg-pink-50 border-primary ring-2 ring-primary'
                                    : 'bg-white border-primaryLight hover:bg-pink-50'
                            }`}
                        >
                            <MapPin size={16} className={`mt-0.5 shrink-0 ${pinned ? 'text-primary' : 'text-gray-400'}`} aria-hidden="true" />
                            <span className="flex-1 text-gray-900">{item.address}</span>
                            {pinned && <span className="shrink-0 text-[11px] font-semibold text-primary">Pinned</span>}
                        </button>
                    );
                })}
            </div>
        </div>
    );
};
