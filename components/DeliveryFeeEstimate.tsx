import React, { useEffect, useState } from 'react';
import { Car, LoaderCircle } from 'lucide-react';

/** Dashboard endpoint: a Lalamove car price from the shop to the customer's pin (api/order-form-delivery-fee.ts). */
export const DELIVERY_FEE_ENDPOINT = 'https://production.cakesandmemories.com/api/order-form-delivery-fee';

type Coordinates = { lat: number; lng: number };
type FeeState =
    | { kind: 'idle' }
    | { kind: 'loading' }
    | { kind: 'ready'; price: number; distanceKm: number | null }
    | { kind: 'unavailable'; reason: string };

interface DeliveryFeeEstimateProps {
    /** The personal order link, or null for the regular form (the dashboard then limits per visitor). */
    facebookU: string | null;
    coordinates: Coordinates | null;
}

const usable = (point: Coordinates | null): point is Coordinates => Boolean(
    point && Number.isFinite(point.lat) && Number.isFinite(point.lng) && !(point.lat === 0 && point.lng === 0),
);

/**
 * The estimated delivery fee for the customer's map pin. The customer pays the driver in cash on the delivery day,
 * so this is information only. Hidden without a pin.
 */
const DeliveryFeeEstimate = ({ facebookU, coordinates }: DeliveryFeeEstimateProps): React.JSX.Element | null => {
    const [state, setState] = useState<FeeState>({ kind: 'idle' });
    const lat = usable(coordinates) ? Number(coordinates.lat.toFixed(5)) : null;
    const lng = usable(coordinates) ? Number(coordinates.lng.toFixed(5)) : null;

    useEffect(() => {
        if (lat === null || lng === null) {
            setState({ kind: 'idle' });
            return;
        }
        const controller = new AbortController();
        setState({ kind: 'loading' });
        // Wait a moment: the pin can still move.
        const timer = window.setTimeout(async () => {
            try {
                const response = await fetch(DELIVERY_FEE_ENDPOINT, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(facebookU ? { facebookU, lat, lng } : { lat, lng }),
                    credentials: 'omit',
                    cache: 'no-store',
                    signal: controller.signal,
                });
                const body = await response.json().catch(() => null) as Record<string, unknown> | null;
                if (controller.signal.aborted) return;
                if (response.ok && body?.available === true && typeof body.price === 'number' && body.price > 0) {
                    setState({ kind: 'ready', price: body.price, distanceKm: typeof body.distanceKm === 'number' ? body.distanceKm : null });
                } else {
                    setState({ kind: 'unavailable', reason: typeof body?.reason === 'string' ? body.reason : 'unavailable' });
                }
            } catch {
                if (!controller.signal.aborted) setState({ kind: 'unavailable', reason: 'unavailable' });
            }
        }, 600);
        return () => {
            controller.abort();
            window.clearTimeout(timer);
        };
    }, [facebookU, lat, lng]);

    if (state.kind === 'idle') return null;

    if (state.kind === 'loading') {
        return (
            <div className="mb-4 rounded-2xl border border-gray-200 bg-gray-50 p-4 flex items-center gap-2 text-sm text-gray-600" role="status">
                <LoaderCircle size={18} className="animate-spin text-primary" aria-hidden="true" />
                Getting your delivery fee estimate…
            </div>
        );
    }

    if (state.kind === 'unavailable') {
        // A fake or missing pin is handled by the pin reminder; say nothing more.
        if (state.reason === 'no_pin') return null;
        return (
            <div className="mb-4 rounded-2xl border border-gray-200 bg-gray-50 p-4 text-sm text-gray-700" role="status">
                {state.reason === 'too_far'
                    ? 'Your pin is outside our area for an online estimate. Our staff will tell you the delivery fee.'
                    : 'We could not estimate the delivery fee right now. Our staff will tell you the delivery fee.'}
            </div>
        );
    }

    return (
        <div className="mb-4 rounded-2xl border border-primaryLight bg-pink-50 p-4" role="status" aria-labelledby="delivery-fee-title">
            <p id="delivery-fee-title" className="flex items-center gap-2 font-semibold text-gray-900">
                <Car size={18} className="text-primary shrink-0" aria-hidden="true" />
                Estimated delivery fee: ₱{state.price.toLocaleString('en-PH')}
            </p>
            <p className="text-xs text-gray-600 mt-1">
                Lalamove car{state.distanceKm !== null ? `, about ${state.distanceKm} km from our shop` : ''}.
            </p>
            <p className="text-sm text-gray-700 mt-2">
                Pay this in cash to the Lalamove driver on the day of delivery.
            </p>
            <p className="text-xs font-medium text-red-600 mt-1">
                This is an estimate. The final price may change because of traffic and driver demand.
            </p>
        </div>
    );
};

export default DeliveryFeeEstimate;
