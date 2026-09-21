import { env } from '../config/env.js';

export interface LocationData {
  latitude?: number | null;
  longitude?: number | null;
  placeId?: string | null;
  formattedAddress?: string | null;
  mapsUrl?: string | null;
  locationSource?: 'manual' | 'google_maps' | 'google_places' | string;
}

export const locationService = {
  /**
   * Generates a safe and standardized Google Maps query URL.
   */
  generateMapsUrl(lat: number, lng: number): string {
    return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
  },

  /**
   * Validates coordinate bounds.
   */
  isValidCoordinates(lat: number, lng: number): boolean {
    return (
      typeof lat === 'number' &&
      !isNaN(lat) &&
      lat >= -90 &&
      lat <= 90 &&
      typeof lng === 'number' &&
      !isNaN(lng) &&
      lng >= -180 &&
      lng <= 180
    );
  },

  /**
   * Geocodes an address string using Google Maps Geocoding API if key is available.
   */
  async geocode(address: string): Promise<{
    latitude: number;
    longitude: number;
    formattedAddress: string;
    placeId: string;
    mapsUrl: string;
  }> {
    const apiKey = env.GOOGLE_MAPS_API_KEY;
    if (!apiKey) {
      // Fallback simulation when API key is not configured
      return {
        latitude: 28.6139,
        longitude: 77.209,
        formattedAddress: address,
        placeId: `sim_place_${Date.now()}`,
        mapsUrl: locationService.generateMapsUrl(28.6139, 77.209),
      };
    }

    const endpoint = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(
      address
    )}&key=${apiKey}`;

    const res = await fetch(endpoint);
    const data = (await res.json()) as any;

    if (data.status !== 'OK' || !data.results?.[0]) {
      throw new Error(`Geocoding failed: ${data.status} - ${data.error_message || 'Address not found'}`);
    }

    const firstResult = data.results[0];
    const lat = firstResult.geometry.location.lat;
    const lng = firstResult.geometry.location.lng;

    return {
      latitude: lat,
      longitude: lng,
      formattedAddress: firstResult.formatted_address,
      placeId: firstResult.place_id,
      mapsUrl: locationService.generateMapsUrl(lat, lng),
    };
  },

  /**
   * Retrieves place details by placeId using Google Places API if key is available.
   */
  async getPlaceDetails(placeId: string): Promise<{
    latitude: number;
    longitude: number;
    formattedAddress: string;
    name?: string;
    placeId: string;
    mapsUrl: string;
  }> {
    const apiKey = env.GOOGLE_MAPS_API_KEY;
    if (!apiKey) {
      return {
        latitude: 28.6139,
        longitude: 77.209,
        formattedAddress: 'Simulated Place Address',
        placeId,
        mapsUrl: locationService.generateMapsUrl(28.6139, 77.209),
      };
    }

    const endpoint = `https://maps.googleapis.com/maps/api/place/details/json?place_id=${encodeURIComponent(
      placeId
    )}&fields=name,formatted_address,geometry,place_id&key=${apiKey}`;

    const res = await fetch(endpoint);
    const data = (await res.json()) as any;

    if (data.status !== 'OK' || !data.result) {
      throw new Error(`Place details lookup failed: ${data.status} - ${data.error_message || 'Place not found'}`);
    }

    const result = data.result;
    const lat = result.geometry.location.lat;
    const lng = result.geometry.location.lng;

    return {
      latitude: lat,
      longitude: lng,
      formattedAddress: result.formatted_address,
      name: result.name,
      placeId: result.place_id,
      mapsUrl: locationService.generateMapsUrl(lat, lng),
    };
  },
};
