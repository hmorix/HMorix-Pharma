export interface GeoCoordinates {
  lat: number;
  lng: number;
  accuracy: number;
  timestamp: string;
}

export function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number;

export function captureCurrentPosition(): Promise<GeoCoordinates>;
