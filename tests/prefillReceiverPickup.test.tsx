import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import OrderForm from '../pages/OrderForm';
import { isPickupAddress, prefilledReceiver, samePerson, sameText } from '../utils/prefill';

const fromMock = vi.hoisted(() => vi.fn());
const rpcMock = vi.hoisted(() => vi.fn());

vi.mock('../services/supabaseClient', () => ({
  supabase: { from: fromMock, rpc: rpcMock, functions: { invoke: vi.fn() } },
}));
vi.mock('../services/messengerService', () => ({ sendMessengerConfirmation: vi.fn() }));
vi.mock('../services/googleMaps', () => ({ googleMapsApiKey: '', loadGoogleMapsLibraries: vi.fn() }));

const facebookU = '7b1f8c52-3a4e-4d1b-9f6a-2c8e5d4a1b90';

const renderDraft = (draft: Record<string, unknown>, savedData: unknown = null) => {
  rpcMock.mockImplementation(async (name: string) => {
    if (name === 'messenger_customer_draft') return { data: { messenger_prefill: { products: [] }, ...draft }, error: null };
    if (name === 'order_form_saved_details') return { data: savedData, error: null };
    return { data: null, error: null };
  });
  return render(
    <MemoryRouter initialEntries={[`/order/${facebookU}`]}>
      <Routes><Route path="/order/:facebookU" element={<OrderForm />} /></Routes>
    </MemoryRouter>,
  );
};

describe('prefill rules', () => {
  it('knows when the receiver is the orderer', () => {
    expect(samePerson('Kristine Magallanes', 'Kristine Tinay Magallanes')).toBe(true);
    expect(samePerson('Rachel Hijara', 'Erick Hijara')).toBe(false);
    expect(samePerson('Anna', 'Anna Cruz')).toBe(false);
    expect(sameText('MG Leceña', 'mg lecena')).toBe(true);
    expect(prefilledReceiver({ Name: 'Glenda Labastida', receiverName: 'Glenda Labastida', receiverContact: '09661524457' })).toBeNull();
    expect(prefilledReceiver({ Name: 'Kat', contact: '0917 111 2222', receiverName: 'Mary', receiverContact: '+639171112222' })).toBeNull();
    expect(prefilledReceiver({ Name: 'Erick Hijara', receiverName: 'Rachel Hijara', receiverContact: '09957461885' }))
      .toEqual({ name: 'Rachel Hijara', contact: '09957461885' });
    expect(prefilledReceiver({ Name: 'Erick Hijara' })).toBeNull();
    expect(isPickupAddress('PICKUP - Cakes and Memories Treehouse')).toBe(true);
    expect(isPickupAddress('Treehouse Building')).toBe(false);
  });
});

describe('OrderForm prefill: receiver, pickup and saved name', () => {
  beforeEach(() => {
    fromMock.mockReset();
    rpcMock.mockReset();
  });

  it('shows a different receiver from the chat', async () => {
    renderDraft({ Name: 'Erick Hijara', facebookname: 'Erick Hijara', Addres: 'Block 6 Lot 5, Modena Subdivision', receiverName: 'Rachel Hijara', receiverContact: '09957461885' });
    expect(await screen.findByLabelText("Receiver's Name")).toHaveValue('Rachel Hijara');
    expect(screen.getByLabelText("Receiver's Contact")).toHaveValue('0995 746 1885');
    expect(screen.getByLabelText('Different Receiver')).toBeChecked();
  });

  it('does not show the orderer as their own receiver', async () => {
    renderDraft({ Name: 'Glenda Labastida', facebookname: 'Glenda Labastida', Addres: 'West Lagoon', receiverName: 'Glenda Labastida', receiverContact: '09661524457' });
    expect(await screen.findByLabelText('Different Receiver')).not.toBeChecked();
    expect(screen.queryByLabelText("Receiver's Name")).not.toBeInTheDocument();
  });

  it('opens a pickup draft as a pickup, and switching to delivery asks for a real address', async () => {
    renderDraft({ Name: 'Ana Reyes', Addres: 'PICKUP - Cakes and Memories Treehouse', receiverName: 'Mara Cruz' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pickup at Treehouse' })).toHaveAttribute('aria-pressed', 'true'));
    fireEvent.click(screen.getByRole('button', { name: 'Delivery' }));
    expect(await screen.findByRole('button', { name: 'Set delivery address' })).toHaveTextContent('Enter the complete delivery address');
    expect(screen.getByLabelText('Different Receiver')).not.toBeChecked();
  });

  it('uses the name from a past order instead of the copied Facebook name', async () => {
    renderDraft({ Name: 'Jaeki Lu', facebookname: 'Jaeki Lu', Addres: '' }, { names: ['Jackie Lou Binoya'], phones: [], addresses: [] });
    await screen.findByRole('group', { name: 'Your saved names' }).catch(() => undefined);
    expect(await screen.findByDisplayValue('Jackie Lou Binoya')).toBeInTheDocument();
    expect(screen.getByLabelText('First & Last Name')).toHaveValue('Jackie Lou Binoya');
  });

  it('keeps a real name the customer typed in the chat', async () => {
    renderDraft({ Name: 'Ana Reyes', facebookname: 'Ana R', Addres: '' }, { names: ['Ana Cruz'], phones: [], addresses: [] });
    await screen.findByRole('group', { name: 'Your saved names' });
    expect(screen.getByLabelText('First & Last Name')).toHaveValue('Ana Reyes');
  });
});
