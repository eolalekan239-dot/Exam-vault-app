import * as Location from 'expo-location';
import { useIsFocused } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, Platform } from 'react-native';

import type { GeoPoint } from '@/utils/geo';

export type LiveFix = GeoPoint & { accuracy?: number; at: number };

/** Whether the app may read the phone's location: "blocked" means only the phone's settings can allow it now. */
export type LocationAccess = 'checking' | 'granted' | 'undetermined' | 'blocked' | 'unavailable';

const accessOf = (response: Location.LocationPermissionResponse): LocationAccess =>
  response.granted ? 'granted' : response.canAskAgain ? 'undetermined' : 'blocked';

const fixOf = (location: Location.LocationObject): LiveFix => ({
  lat: location.coords.latitude,
  lon: location.coords.longitude,
  accuracy: location.coords.accuracy ?? undefined,
  at: location.timestamp,
});

/** Keeps the newer of two positions (a cached one can arrive after a live one). */
const newer = (current: LiveFix | null, next: LiveFix) => (current && current.at > next.at ? current : next);

/**
 * Where the phone is while the screen is open: GPS updates every few metres, and the compass
 * when `compass` is on. It asks for location only when the student taps (`request`), never on
 * its own. Works in Expo Go; on the web it uses the browser's location (no compass).
 */
export function useLiveLocation({ compass = false }: { compass?: boolean } = {}) {
  const focused = useIsFocused();
  const [access, setAccess] = useState<LocationAccess>('checking');
  const [fix, setFix] = useState<LiveFix | null>(null);
  const [heading, setHeading] = useState<number | null>(null);
  /** The phone's location switch (GPS) is off, though the app is allowed. */
  const [servicesOff, setServicesOff] = useState(false);

  useEffect(() => {
    let live = true;
    Location.getForegroundPermissionsAsync()
      .then((response) => {
        if (live) setAccess(accessOf(response));
      })
      .catch(() => {
        if (live) setAccess('unavailable');
      });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!focused || access !== 'granted') return;
    let live = true;
    let subscription: Location.LocationSubscription | undefined;
    const take = (location: Location.LocationObject) => {
      if (live) setFix((current) => newer(current, fixOf(location)));
    };
    Location.hasServicesEnabledAsync()
      .then((enabled) => {
        if (live) setServicesOff(!enabled);
      })
      .catch(() => {});
    // A quick answer from the last known position, then live updates as the student walks.
    Location.getLastKnownPositionAsync({ maxAge: 120_000 })
      .then((location) => {
        if (location) take(location);
      })
      .catch(() => {});
    Location.watchPositionAsync({ accuracy: Location.Accuracy.High, distanceInterval: 3, timeInterval: 2000 }, take)
      .then((s) => {
        if (live) subscription = s;
        else s.remove();
      })
      .catch(() => {});
    return () => {
      live = false;
      subscription?.remove();
    };
  }, [focused, access]);

  const compassOn = compass && focused && access === 'granted' && Platform.OS !== 'web';
  useEffect(() => {
    if (!compassOn) return;
    let live = true;
    let subscription: Location.LocationSubscription | undefined;
    let last = -1;
    Location.watchHeadingAsync((reading) => {
      const value = reading.trueHeading >= 0 ? reading.trueHeading : reading.magHeading;
      // Small wobbles don't redraw the screen.
      const moved = last < 0 ? 360 : Math.abs(((value - last + 540) % 360) - 180);
      if (!live || moved < 4) return;
      last = value;
      setHeading(Math.round(value));
    })
      .then((s) => {
        if (live) subscription = s;
        else s.remove();
      })
      .catch(() => {});
    return () => {
      live = false;
      subscription?.remove();
    };
  }, [compassOn]);

  return {
    access,
    fix: access === 'granted' ? fix : null,
    /** Which way the phone faces, in degrees from north, while the compass is on. */
    heading: compassOn ? heading : null,
    servicesOff: access === 'granted' && servicesOff,
    /** Asks for location (or opens the phone's settings when it was turned down for good). */
    async request() {
      if (access === 'blocked') {
        Linking.openSettings().catch(() => {});
        return false;
      }
      try {
        const response = await Location.requestForegroundPermissionsAsync();
        setAccess(accessOf(response));
        return response.granted;
      } catch {
        setAccess('unavailable');
        return false;
      }
    },
    /** Asks the phone to switch its location on (Android shows its own prompt). */
    async enableServices() {
      try {
        if (Platform.OS === 'android') await Location.enableNetworkProviderAsync();
        else await Linking.openSettings();
        setServicesOff(!(await Location.hasServicesEnabledAsync()));
      } catch {
        // The student said no.
      }
    },
    /** A fresh position now, for "Where I am now". */
    async locate(): Promise<LiveFix | null> {
      if (access !== 'granted') return null;
      try {
        const next = fixOf(await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }));
        setFix((current) => newer(current, next));
        return next;
      } catch {
        return null;
      }
    },
  };
}
