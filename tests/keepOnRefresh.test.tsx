import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import OrderForm from '../pages/OrderForm';
import { DRAFT_MAX_AGE_MS, draftKey, filesSignature, loadDraftText, regularFormKey, saveDraftText } from '../utils/formDraftStorage';

const fromMock = vi.hoisted(() => vi.fn());
const rpcMock = vi.hoisted(() => vi.fn());
const savedPhoto = vi.hoisted(() => ({ files: null as null | { products: File[][]; payment: File | null } }));

vi.mock('../services/supabaseClient', () => ({ supabase: { from: fromMock, rpc: rpcMock, functions: { invoke: vi.fn() } } }));
vi.mock('../services/messengerService', () => ({ sendMessengerConfirmation: vi.fn() }));
vi.mock('../services/googleMaps', () => ({ googleMapsApiKey: '', loadGoogleMapsLibraries: vi.fn() }));
// jsdom has no IndexedDB: stand in for the photo store.
vi.mock('../utils/formDraftStorage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/formDraftStorage')>();
  return {
    ...actual,
    loadDraftFiles: vi.fn(async () => savedPhoto.files),
    saveDraftFiles: vi.fn(async (_key: string, files: { products: File[][]; payment: File | null }) => { savedPhoto.files = files; }),
    clearDraft: vi.fn(async (key: string) => { localStorage.removeItem(actual.draftKey(key)); sessionStorage.removeItem(actual.draftKey(key)); savedPhoto.files = null; }),
    pruneDraftFiles: vi.fn(async () => undefined),
  };
});

const LINK = '60ce0d92-1fa2-4d9d-a50e-9efdd6ac26ce';
const renderAt = (path: string) => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/order/:subscriberId/:numProducts" element={<OrderForm />} />
      <Route path="/order/:facebookU" element={<OrderForm />} />
    </Routes>
  </MemoryRouter>,
);
const waitForSave = () => act(() => new Promise((resolve) => setTimeout(resolve, 600)));

describe('formDraftStorage', () => {
  beforeEach(() => localStorage.clear());

  it('saves and loads the text, and forgets it after 14 days', () => {
    saveDraftText('k', { values: { name: 'Ana' }, deliveryCoordinates: { lat: 10.34, lng: 123.9 }, addressSource: 'map' }, 1000);
    expect(loadDraftText('k', 2000)).toMatchObject({ values: { name: 'Ana' }, deliveryCoordinates: { lat: 10.34, lng: 123.9 } });
    expect(loadDraftText('k', 1000 + DRAFT_MAX_AGE_MS + 1)).toBeNull();
    expect(localStorage.getItem(draftKey('k'))).toBeNull();
  });

  it('keeps the regular form only in this tab (sessionStorage)', () => {
    const key = regularFormKey();
    expect(key).toMatch(/^default-user:/);
    saveDraftText(key, { values: { name: 'Walk-in' }, deliveryCoordinates: null, addressSource: 'manual' });
    expect(sessionStorage.getItem(draftKey(key))).not.toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it('ignores a broken copy', () => {
    localStorage.setItem(draftKey('k'), '{not json');
    expect(loadDraftText('k')).toBeNull();
  });

  it('changes the photo signature only when the photos change', () => {
    const photo = new File(['x'], 'cake.jpg', { type: 'image/jpeg', lastModified: 5 });
    expect(filesSignature({ products: [[photo]], payment: null })).toBe(filesSignature({ products: [[photo]], payment: null }));
    expect(filesSignature({ products: [[photo]], payment: null })).not.toBe(filesSignature({ products: [[]], payment: null }));
  });
});

describe('OrderForm keeps what the customer entered after a refresh', () => {
  beforeEach(() => {
    localStorage.clear();
    savedPhoto.files = null;
    fromMock.mockReset();
    rpcMock.mockReset().mockResolvedValue({ data: null, error: null });
  });
  afterEach(() => vi.restoreAllMocks());

  it('regular form: puts back the typed details and a photo, with a "Start over" button', async () => {
    const first = renderAt('/order/default-user/1');
    fireEvent.change(screen.getByLabelText('First & Last Name'), { target: { value: 'Ana Cruz' } });
    fireEvent.change(screen.getByLabelText('Contact Number'), { target: { value: '09171234567' } });
    await waitForSave();
    const tabKey = regularFormKey();
    expect(loadDraftText(tabKey)?.values).toMatchObject({ name: 'Ana Cruz', contact: '0917 123 4567' });
    expect(localStorage.length).toBe(0); // the regular form keeps nothing beyond this tab
    first.unmount();

    savedPhoto.files = { products: [[new File(['x'], 'design.jpg', { type: 'image/jpeg' })]], payment: null };
    renderAt('/order/default-user/1');
    expect(await screen.findByText('We kept what you entered before.')).toBeInTheDocument();
    expect(screen.getByLabelText('First & Last Name')).toHaveValue('Ana Cruz');
    expect(screen.getByLabelText('Contact Number')).toHaveValue('0917 123 4567');
    expect(screen.getByAltText('Preview 1')).toBeInTheDocument();

    vi.spyOn(console, 'error').mockImplementation(() => {}); // jsdom cannot reload the page
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    await waitFor(() => expect(sessionStorage.getItem(draftKey(tabKey))).toBeNull());
  });

  it('Messenger link: the customer\'s own changes win over the chat draft after a refresh', async () => {
    rpcMock.mockImplementation(async (name: string) => (
      name === 'messenger_customer_draft'
        ? { data: { messenger_prefill: { products: [] }, Name: 'Ana', contact: '09171234567', Addres: '' }, error: null }
        : { data: null, error: null }
    ));
    const first = renderAt(`/order/${LINK}`);
    await waitFor(() => expect(screen.getByLabelText('First & Last Name')).toHaveValue('Ana'));
    await waitForSave();
    fireEvent.change(screen.getByLabelText('First & Last Name'), { target: { value: 'Ana Maria Cruz' } });
    await waitForSave();
    first.unmount();

    renderAt(`/order/${LINK}`);
    expect(await screen.findByText('We kept what you entered before.')).toBeInTheDocument();
    expect(screen.getByLabelText('First & Last Name')).toHaveValue('Ana Maria Cruz');
  });

  it('shows no banner the first time', async () => {
    renderAt('/order/default-user/1');
    await waitForSave();
    expect(screen.queryByText('We kept what you entered before.')).not.toBeInTheDocument();
  });
});
