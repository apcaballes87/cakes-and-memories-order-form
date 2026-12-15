import React, { useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle2, LoaderCircle, MapPin } from 'lucide-react';
import Header from '../components/Header';
import AddressModal, { type AddressSelection } from '../components/AddressModal';
import MapPlaceholder from '../components/MapPlaceholder';
import DeliveryFeeEstimate from '../components/DeliveryFeeEstimate';

/** Dashboard endpoint that saves the pinned address for the customer's Messenger ID (api/messenger-address-pin.ts). */
export const SAVE_ADDRESS_ENDPOINT = 'https://production.cakesandmemories.com/api/messenger-address-pin';

type SaveState = { kind: 'idle' } | { kind: 'saving' } | { kind: 'saved' } | { kind: 'error'; message: string };

/**
 * The address page (Alan, 2026-12-15). The Messenger bot sends orderformcebu.cakesandmemories.com/address/<psid> when a
 * customer asks about the delivery fee. They pin their address, see the Lalamove car fee right now, and save it for
 * their order. Nothing else is on this page.
 */
const AddressPin = (): React.JSX.Element => {
    const { psid = '' } = useParams();
    const validLink = /^[0-9]{6,25}$/.test(psid);
    const [isModalOpen, setModalOpen] = useState(validLink);
    const [selection, setSelection] = useState<AddressSelection | null>(null);
    const [save, setSave] = useState<SaveState>({ kind: 'idle' });

    const saveAddress = async () => {
        if (!selection?.address) return;
        setSave({ kind: 'saving' });
        try {
            const response = await fetch(SAVE_ADDRESS_ENDPOINT, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    psid,
                    address: selection.address,
                    lat: selection.coordinates?.lat ?? null,
                    lng: selection.coordinates?.lng ?? null,
                }),
                credentials: 'omit',
                cache: 'no-store',
            });
            if (response.ok) {
                setSave({ kind: 'saved' });
                return;
            }
            setSave({
                kind: 'error',
                message: response.status === 429
                    ? 'You saved many addresses just now. Please wait a moment and try again.'
                    : response.status === 404
                        ? 'This link is not complete. Please send us your address in Messenger instead.'
                        : 'We could not save the address. Please try again.',
            });
        } catch {
            setSave({ kind: 'error', message: 'We could not save the address. Please check your connection and try again.' });
        }
    };

    return (
        <div className="font-sans min-h-screen bg-lightBg">
            <Header />
            <main className="max-w-md mx-auto p-4">
                <h1 className="text-xl font-bold text-gray-900 mb-2">Pin your delivery address</h1>
                {!validLink ? (
                    <p className="text-gray-700" role="alert">This link is not complete. Please send us your address in Messenger instead.</p>
                ) : (
                    <>
                        <p className="text-gray-700 mb-4">
                            See the Lalamove car fee to your address right now. We will also save the address for your cake order.
                        </p>
                        <div
                            role="button"
                            tabIndex={0}
                            aria-label="Set delivery address"
                            onClick={() => setModalOpen(true)}
                            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setModalOpen(true); }}
                            className="w-full px-4 py-3 border border-primaryLight rounded-2xl bg-white cursor-pointer min-h-[50px] flex items-center gap-2 mb-3"
                        >
                            <MapPin className="w-5 h-5 text-primary shrink-0" />
                            {selection?.address
                                ? <span className="text-gray-900">{selection.address}</span>
                                : <span className="text-gray-500">Tap to pin your address on the map</span>}
                        </div>
                        {selection && (
                            <>
                                <MapPlaceholder
                                    address={selection.address}
                                    coordinates={selection.coordinates}
                                    onAddPin={() => setModalOpen(true)}
                                />
                                <DeliveryFeeEstimate facebookU={null} coordinates={selection.coordinates} />
                                {save.kind === 'saved' ? (
                                    <p className="mt-4 flex items-center gap-2 rounded-2xl border border-teal bg-teal/10 p-3 text-gray-900" role="status">
                                        <CheckCircle2 className="w-5 h-5 text-tealDark shrink-0" />
                                        Saved! You can go back to Messenger now.
                                    </p>
                                ) : (
                                    <button
                                        type="button"
                                        onClick={() => { void saveAddress(); }}
                                        disabled={save.kind === 'saving'}
                                        className="mt-4 w-full rounded-full bg-primary px-4 py-3 font-semibold text-white disabled:opacity-60 flex items-center justify-center gap-2"
                                    >
                                        {save.kind === 'saving' && <LoaderCircle className="w-4 h-4 animate-spin" />}
                                        Save my address
                                    </button>
                                )}
                                {save.kind === 'error' && <p className="mt-2 text-sm text-red-600" role="alert">{save.message}</p>}
                            </>
                        )}
                    </>
                )}
            </main>
            {validLink && (
                <AddressModal
                    isOpen={isModalOpen}
                    onClose={() => setModalOpen(false)}
                    currentSelection={selection}
                    onSelect={(picked) => {
                        setSelection(picked);
                        setSave({ kind: 'idle' });
                        setModalOpen(false);
                    }}
                />
            )}
        </div>
    );
};

export default AddressPin;
