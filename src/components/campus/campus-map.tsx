import { isRunningInExpoGo } from 'expo';
import Constants from 'expo-constants';
import { useImperativeHandle, useRef } from 'react';
import { Platform, StyleSheet } from 'react-native';
import MapView, { Marker, Polyline, type Region } from 'react-native-maps';

import { CampusPlot } from '@/components/campus/plot';
import type { CampusMapProps } from '@/components/campus/types';
import { categoryInfo } from '@/utils/campus';
import { CAMPUS_DELTA, type GeoPoint } from '@/utils/geo';

const extra = Constants.expoConfig?.extra as { googleMaps?: boolean } | undefined;

/**
 * Whether the phone can draw a real map. iOS uses Apple Maps, which needs no key. Android uses
 * Google Maps: Expo Go brings its own key, and an app build gets one from the GOOGLE_MAPS_API_KEY
 * environment variable when it's built (see app.config.js). A build without one would crash on
 * the map, so it shows the offline plan instead.
 */
export const MAPS_READY = Platform.OS === 'ios' || isRunningInExpoGo() || extra?.googleMaps === true;

/** Whether the student can move the map under a fixed cross to pick a spot. */
export const CAN_PICK_ON_MAP = MAPS_READY;

const ROUTE_COLOR = '#D8B25B';

const toLatLng = (p: GeoPoint) => ({ latitude: p.lat, longitude: p.lon });

/** The campus map: Apple or Google Maps with the student's places, or the offline plan. */
export function CampusMap(props: CampusMapProps) {
  return MAPS_READY ? <NativeMap {...props} /> : <CampusPlot {...props} />;
}

function NativeMap({ ref, pins, selectedId, route, initialRegion, satellite, showsUser, onSelect, onLongPress }: CampusMapProps) {
  const map = useRef<MapView>(null);
  const region = useRef<Region>(initialRegion);
  /** When a pin was last tapped: the map's own tap that follows it shouldn't clear the selection. */
  const markerTapAt = useRef(0);

  useImperativeHandle(
    ref,
    () => {
      const focus = (point: GeoPoint, delta = CAMPUS_DELTA) => {
        const zoom = Math.min(delta, region.current.latitudeDelta);
        map.current?.animateToRegion({ ...toLatLng(point), latitudeDelta: zoom, longitudeDelta: zoom }, 450);
      };
      return {
        focus,
        fit(points) {
          if (points.length === 1) focus(points[0]);
          else if (points.length > 1) map.current?.fitToCoordinates(points.map(toLatLng), { edgePadding: { top: 70, right: 70, bottom: 70, left: 70 }, animated: true });
        },
        centre: () => ({ lat: region.current.latitude, lon: region.current.longitude }),
      };
    },
    [],
  );

  return (
    <MapView
      ref={map}
      style={StyleSheet.absoluteFill}
      initialRegion={initialRegion}
      mapType={satellite ? 'hybrid' : 'standard'}
      showsUserLocation={showsUser}
      showsMyLocationButton={false}
      showsCompass
      toolbarEnabled={false}
      onRegionChangeComplete={(next) => {
        region.current = next;
      }}
      onPress={(e) => {
        if (e.nativeEvent.action === 'marker-press' || Date.now() - markerTapAt.current < 500) return;
        onSelect(undefined);
      }}
      onLongPress={(e) => onLongPress({ lat: e.nativeEvent.coordinate.latitude, lon: e.nativeEvent.coordinate.longitude })}>
      {pins.map((pin) => (
        <Marker
          key={pin.id}
          identifier={pin.id}
          coordinate={toLatLng(pin)}
          title={pin.name}
          description={categoryInfo(pin.category).one}
          pinColor={categoryInfo(pin.category).color}
          opacity={selectedId && pin.id !== selectedId ? 0.55 : 1}
          zIndex={pin.id === selectedId ? 2 : 1}
          onPress={() => {
            markerTapAt.current = Date.now();
            onSelect(pin.id);
          }}
        />
      ))}
      {route ? <Polyline coordinates={route.map(toLatLng)} strokeColor={ROUTE_COLOR} strokeWidth={4} lineDashPattern={[10, 8]} /> : null}
    </MapView>
  );
}
