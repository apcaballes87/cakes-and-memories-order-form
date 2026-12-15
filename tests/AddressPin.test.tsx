import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AddressPin, { SAVE_ADDRESS_ENDPOINT } from '../pages/AddressPin';
import { addressHashFor } from '../utils/addressPath';

vi.mock('../services/googleMaps', () => ({
  googleMapsApiKey: '',
  loadGoogleMapsLibraries: vi.fn(),
}));

const renderAt = (path: string) => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes><Route path="/address/:psid" element={<AddressPin />} /></Routes>
  </MemoryRouter>,
);

afterEach(() => vi.unstubAllGlobals());

describe('address page (2026-12-15)', () => {
  it('turns the bot link /address/<psid> into the hash route, and nothing else', () => {
    expect(addressHashFor('/address/25024433377211078', '')).toBe('/#/address/25024433377211078');
    expect(addressHashFor('/address/25024433377211078/', '#/')).toBe('/#/address/25024433377211078');
    expect(addressHashFor('/address/abc', '')).toBeNull();
    expect(addressHashFor('/', '')).toBeNull();
    expect(addressHashFor('/address/25024433377211078', '#/order/x')).toBeNull();
  });

  it('says a broken link is not complete', () => {
    renderAt('/address/abc');
    expect(screen.getByRole('alert')).toHaveTextContent('This link is not complete');
  });

  it('saves the address for the Messenger ID and says to go back to Messenger', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ saved: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    renderAt('/address/25024433377211078');
    // The address picker opens at once (manual mode in tests: no map key).
    fireEvent.change(screen.getByLabelText(/complete delivery address/i), { target: { value: 'Unit 3, IT Park, Lahug, Cebu City' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Address' }));
    fireEvent.click(await screen.findByRole('button', { name: /Save my address/ }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Saved! You can go back to Messenger now.'));
    const saveCall = fetchMock.mock.calls.find((call) => String(call[0]) === SAVE_ADDRESS_ENDPOINT);
    expect(JSON.parse(String((saveCall![1] as RequestInit).body))).toEqual({ psid: '25024433377211078', address: 'Unit 3, IT Park, Lahug, Cebu City', lat: null, lng: null });
  });

  it('shows a clear message when saving fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })));
    renderAt('/address/25024433377211078');
    fireEvent.change(screen.getByLabelText(/complete delivery address/i), { target: { value: 'Banilad, Cebu City' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Address' }));
    fireEvent.click(await screen.findByRole('button', { name: /Save my address/ }));
    expect(await screen.findByText('We could not save the address. Please try again.')).toBeInTheDocument();
  });
});
