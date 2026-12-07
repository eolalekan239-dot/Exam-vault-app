import * as Location from 'expo-location';
import { Platform } from 'react-native';

import type { Institution } from '@/data/institutions';
import { inNigeria, type GeoPoint } from '@/utils/geo';

/**
 * Roughly where a school is, from its name, using the phone's own place search (Android and iOS;
 * Android needs location permission first). It runs once per school so its map opens in the right
 * town. Null when nothing turns up in Nigeria, or there's no connection.
 */
export async function findCampus(school: Pick<Institution, 'name' | 'city' | 'state'>): Promise<GeoPoint | null> {
  if (Platform.OS === 'web') return null;
  const place = [school.city, school.state === 'FCT' ? 'Abuja' : school.state].filter(Boolean).join(', ');
  for (const query of [`${school.name}, ${place}, Nigeria`, `${school.name}, Nigeria`]) {
    try {
      const results = await Location.geocodeAsync(query);
      const hit = results.map((r) => ({ lat: r.latitude, lon: r.longitude })).find(inNigeria);
      if (hit) return hit;
    } catch {
      return null;
    }
  }
  return null;
}
