import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import OrderForm from '../pages/OrderForm';
import { parseSavedDetails } from '../components/SavedChoices';

const fromMock = vi.hoisted(() => vi.fn());
const rpcMock = vi.hoisted(() => vi.fn());

vi.mock('../services/supabaseClient', () => ({
  supabase: { from: fromMock, rpc: rpcMock, functions: { invoke: vi.fn() } },
}));
vi.mock('../services/messengerService', () => ({ sendMessengerConfirmation: vi.fn() }));
vi.mock('../services/googleMaps', () => ({ googleMapsApiKey: '', loadGoogleMapsLibraries: vi.fn() }));

const facebookU = '60ce0d92-1fa2-4d9d-a50e-9efdd6ac26ce';
const saved = {
  names: ['Ana Cruz', 'Ana Marie Cruz'],
  phones: ['09171234567', '09281234567'],
  addresses: [
    { address: '11 Roosevelt Drive, Busay, Cebu City', lat: 10.3401, lng: 123.8952 },
    { address: 'Sterling Building, Osmena Blvd, Cebu City', lat: null, lng: null },
  ],
};

const renderDraft = (draft: Record<string, unknown>, savedData: unknown = saved) => {
  rpcMock.mockImplementation(async (name: string) => {
    if (name === 'messenger_customer_draft') return { data: draft, error: null };
    if (name === 'order_form_saved_details') return { data: savedData, error: null };
    return { data: null, error: null };
  });
  return render(
    <MemoryRouter initialEntries={[`/order/${facebookU}`]}>
      <Routes><Route path="/order/:facebookU" element={<OrderForm />} /></Routes>
    </MemoryRouter>,
  );
};

describe('parseSavedDetails', () => {
  it('keeps good values and drops bad ones', () => {
    expect(parseSavedDetails({
      names: ['Ana Cruz', '', 3],
      phones: ['09171234567', null],
      addresses: [{ address: 'Busay', lat: 10.3, lng: 123.9 }, { address: 'No pin', lat: null, lng: 'x' }, { lat: 1 }],
    })).toEqual({
      names: ['Ana Cruz'],
      phones: ['09171234567'],
      addresses: [{ address: 'Busay', lat: 10.3, lng: 123.9 }, { address: 'No pin', lat: null, lng: null }],
    });
  });

  it('returns null for nothing saved or a bad answer', () => {
    expect(parseSavedDetails(null)).toBeNull();
    expect(parseSavedDetails('x')).toBeNull();
    expect(parseSavedDetails({ names: [], phones: [], addresses: [] })).toBeNull();
  });
});

describe('OrderForm saved details (repeat customer)', () => {
  beforeEach(() => {
    fromMock.mockReset();
    rpcMock.mockReset();
  });

  it('fills a blank name and number, and lets the customer pick a saved address', async () => {
    renderDraft({ messenger_prefill: { products: [] }, Name: '', contact: '', Addres: '' });

    const names = await screen.findByRole('group', { name: 'Your saved names' });
    expect(screen.getByLabelText('First & Last Name')).toHaveValue('Ana Cruz');
    expect(screen.getByLabelText('Contact Number')).toHaveValue('0917 123 4567');
    expect(rpcMock).toHaveBeenCalledWith('order_form_saved_details', { p_facebook_u: facebookU });

    fireEvent.click(within(names).getByRole('button', { name: 'Ana Marie Cruz' }));
    expect(screen.getByLabelText('First & Last Name')).toHaveValue('Ana Marie Cruz');

    const numbers = screen.getByRole('group', { name: 'Your saved numbers' });
    fireEvent.click(within(numbers).getByRole('button', { name: '0928 123 4567' }));
    expect(screen.getByLabelText('Contact Number')).toHaveValue('0928 123 4567');

    // The address is never chosen for the customer.
    expect(screen.getByRole('button', { name: 'Set delivery address' })).toHaveTextContent('Enter the complete delivery address');
    const addresses = screen.getByRole('group', { name: 'Your saved addresses' });
    fireEvent.click(within(addresses).getByRole('button', { name: /Roosevelt Drive/ }));
    expect(screen.getByRole('button', { name: 'Set delivery address' })).toHaveTextContent('11 Roosevelt Drive, Busay, Cebu City');
    expect(within(addresses).getByRole('button', { name: /Roosevelt Drive/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps the name and number the chat already gave', async () => {
    renderDraft({ messenger_prefill: { products: [] }, Name: 'Ana Reyes', contact: '09991234567', Addres: '' });
    await screen.findByRole('group', { name: 'Your saved names' });
    expect(screen.getByLabelText('First & Last Name')).toHaveValue('Ana Reyes');
    expect(screen.getByLabelText('Contact Number')).toHaveValue('09991234567');
  });

  it('shows nothing for a first-time customer or an old-style link', async () => {
    renderDraft({ messenger_prefill: { products: [] }, Name: '', contact: '', Addres: '' }, null);
    expect(await screen.findByLabelText('First & Last Name')).toHaveValue('');
    expect(screen.queryByRole('group', { name: 'Your saved addresses' })).not.toBeInTheDocument();

    rpcMock.mockClear();
    renderDraft({ Name: '', contact: '', Addres: '' });
    await screen.findAllByLabelText('First & Last Name');
    expect(rpcMock).not.toHaveBeenCalledWith('order_form_saved_details', expect.anything());
  });
});
