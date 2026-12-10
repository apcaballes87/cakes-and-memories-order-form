import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import MapPlaceholder from '../components/MapPlaceholder';

vi.mock('../services/googleMaps', () => ({
  googleMapsApiKey: 'test-key',
  loadGoogleMapsLibraries: vi.fn(),
}));

describe('MapPlaceholder pin reminder', () => {
  it('asks for a map pin when the address has none', () => {
    const onAddPin = vi.fn();
    render(<MapPlaceholder address="Unit 2, Example Building, Cebu City" coordinates={null} onAddPin={onAddPin} />);

    expect(screen.getByText('No map pin yet')).toBeInTheDocument();
    expect(screen.getByText('You can still submit the form without a pin.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add my map pin' }));
    expect(onAddPin).toHaveBeenCalledTimes(1);
  });

  it('shows the map, not the reminder, when there is a pin', () => {
    render(<MapPlaceholder address="Unit 2, Example Building, Cebu City" coordinates={{ lat: 10.31, lng: 123.88 }} onAddPin={vi.fn()} />);
    expect(screen.queryByText('No map pin yet')).not.toBeInTheDocument();
    expect(screen.getByAltText('Delivery location map')).toBeInTheDocument();
  });

  it('shows no reminder before an address is entered, or in the staff preview', () => {
    const { rerender } = render(<MapPlaceholder address="" coordinates={null} onAddPin={vi.fn()} />);
    expect(screen.queryByText('No map pin yet')).not.toBeInTheDocument();
    rerender(<MapPlaceholder address="Unit 2, Example Building, Cebu City" coordinates={null} />);
    expect(screen.queryByText('No map pin yet')).not.toBeInTheDocument();
  });
});
