import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DeliveryFeeEstimate, { DELIVERY_FEE_ENDPOINT } from '../components/DeliveryFeeEstimate';

const LINK = '60ce0d92-1fa2-4d9d-a50e-9efdd6ac26ce';
const PIN = { lat: 10.340123456, lng: 123.895212345 };
const reply = (body: unknown, status = 200) => vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));

describe('DeliveryFeeEstimate', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('shows the car estimate, how to pay, and that the price can change', async () => {
    const fetchMock = reply({ available: true, price: 236, currency: 'PHP', distanceKm: 4.1, vehicle: 'car' });
    vi.stubGlobal('fetch', fetchMock);
    render(<DeliveryFeeEstimate facebookU={LINK} coordinates={PIN} />);

    expect(await screen.findByText('Estimated delivery fee: ₱236', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByText('Lalamove car, about 4.1 km from our shop.')).toBeInTheDocument();
    expect(screen.getByText('Pay this in cash to the Lalamove driver on the day of delivery.')).toBeInTheDocument();
    expect(screen.getByText('This is an estimate. The final price may change because of traffic and driver demand.')).toHaveClass('text-red-600');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(DELIVERY_FEE_ENDPOINT);
    expect(JSON.parse(init.body)).toEqual({ facebookU: LINK, lat: 10.34012, lng: 123.89521 });
  });

  it('tells the customer that staff will give the fee when there is no estimate', async () => {
    vi.stubGlobal('fetch', reply({ available: false, reason: 'unavailable' }));
    const { unmount } = render(<DeliveryFeeEstimate facebookU={LINK} coordinates={PIN} />);
    expect(await screen.findByText(/Our staff will tell you the delivery fee/, {}, { timeout: 3000 })).toBeInTheDocument();
    unmount();

    vi.stubGlobal('fetch', reply({ available: false, reason: 'too_far' }));
    render(<DeliveryFeeEstimate facebookU={LINK} coordinates={PIN} />);
    expect(await screen.findByText(/outside our area for an online estimate/, {}, { timeout: 3000 })).toBeInTheDocument();
  });

  it('asks nothing without a pin', () => {
    const fetchMock = reply({});
    vi.stubGlobal('fetch', fetchMock);
    const { container } = render(<DeliveryFeeEstimate facebookU={LINK} coordinates={null} />);
    expect(container).toBeEmptyDOMElement();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('also works on the regular form (no order link)', async () => {
    const fetchMock = reply({ available: true, price: 180, currency: 'PHP', distanceKm: 3, vehicle: 'car' });
    vi.stubGlobal('fetch', fetchMock);
    render(<DeliveryFeeEstimate facebookU={null} coordinates={PIN} />);
    expect(await screen.findByText('Estimated delivery fee: ₱180', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ lat: 10.34012, lng: 123.89521 });
  });

  it('shows the staff message when the request fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    render(<DeliveryFeeEstimate facebookU={LINK} coordinates={PIN} />);
    expect(await screen.findByText(/We could not estimate the delivery fee right now/, {}, { timeout: 3000 })).toBeInTheDocument();
  });
});
