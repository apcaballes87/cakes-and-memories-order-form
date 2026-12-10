import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AddressModal from '../components/AddressModal';
import { loadGoogleMapsLibraries } from '../services/googleMaps';

vi.mock('../services/googleMaps', () => ({
  googleMapsApiKey: 'test-key',
  loadGoogleMapsLibraries: vi.fn(),
}));

class FakeMap {
  center: { lat: number; lng: number };
  constructor(_element: HTMLElement, options: { center: { lat: number; lng: number } }) {
    this.center = options.center;
  }
  addListener() { return { remove: () => undefined }; }
  getCenter() { return { toJSON: () => this.center }; }
  setCenter(center: { lat: number; lng: number }) { this.center = center; }
  setZoom() { return undefined; }
}

class FakeGeocoder {
  geocode() { return Promise.resolve({ results: [{ formatted_address: 'Pinned place, Cebu City' }] }); }
}

const renderModal = (onSelect = vi.fn(), coordinates: { lat: number; lng: number } | null = null) => {
  render(
    <AddressModal
      isOpen
      onClose={vi.fn()}
      onSelect={onSelect}
      currentSelection={coordinates ? { address: 'Unit 2, Example Building, Cebu City', coordinates, source: 'map' } : null}
    />,
  );
  return onSelect;
};

const typeAddress = () => {
  fireEvent.change(screen.getByLabelText(/complete delivery address/i), {
    target: { value: 'Unit 2, Example Building, Cebu City' },
  });
};

describe('AddressModal pin reminder', () => {
  beforeEach(() => {
    vi.mocked(loadGoogleMapsLibraries)
      .mockReset()
      .mockResolvedValue({ Map: FakeMap, Geocoder: FakeGeocoder, PlaceAutocompleteElement: undefined } as never);
  });

  it('asks for a pin once, then lets the customer continue without one', async () => {
    const onSelect = renderModal();
    await screen.findByRole('button', { name: 'Use current location' });
    await waitFor(() => expect(screen.queryByText('Loading map...')).not.toBeInTheDocument());

    typeAddress();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Address' }));

    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByText('Please add a map pin')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm Address' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Continue without a pin' }));
    expect(onSelect).toHaveBeenCalledWith({
      address: 'Unit 2, Example Building, Cebu City',
      coordinates: null,
      source: 'manual',
    });
  });

  it('saves the pin when the customer uses their location from the reminder', async () => {
    const getCurrentPosition = vi.fn((success: PositionCallback) => success({
      coords: { latitude: 10.33, longitude: 123.9 },
    } as GeolocationPosition));
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition } });

    const onSelect = renderModal();
    await waitFor(() => expect(screen.queryByText('Loading map...')).not.toBeInTheDocument());
    await screen.findByRole('button', { name: 'Use current location' });

    typeAddress();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Address' }));
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));

    const confirm = await screen.findByRole('button', { name: 'Confirm Address' });
    expect(screen.queryByText('Please add a map pin')).not.toBeInTheDocument();
    fireEvent.click(confirm);
    expect(onSelect).toHaveBeenCalledWith({
      address: 'Unit 2, Example Building, Cebu City',
      coordinates: { lat: 10.33, lng: 123.9 },
      source: 'map',
    });
  });

  it('treats the unmoved default map center as no pin', async () => {
    const onSelect = renderModal(vi.fn(), { lat: 10.3157, lng: 123.8854 });
    await waitFor(() => expect(screen.queryByText('Loading map...')).not.toBeInTheDocument());
    await screen.findByRole('button', { name: 'Use current location' });

    fireEvent.click(screen.getByRole('button', { name: 'Confirm Address' }));
    expect(screen.getByText('Please add a map pin')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue without a pin' }));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ coordinates: null, source: 'manual' }));
  });

  it('does not ask again when the address already has a pin', async () => {
    const onSelect = renderModal(vi.fn(), { lat: 10.31, lng: 123.88 });
    await waitFor(() => expect(screen.queryByText('Loading map...')).not.toBeInTheDocument());
    await screen.findByRole('button', { name: 'Use current location' });

    fireEvent.click(screen.getByRole('button', { name: 'Confirm Address' }));
    expect(screen.queryByText('Please add a map pin')).not.toBeInTheDocument();
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ coordinates: { lat: 10.31, lng: 123.88 }, source: 'map' }));
  });
});
