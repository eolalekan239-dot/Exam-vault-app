import { isRunningInExpoGo } from 'expo';
import Constants from 'expo-constants';
import { useImperativeHandle, useRef } from 'react';
import { Platform, StyleSheet } from 'react-native';
import MapView, { Circle, Marker, Polygon, Polyline, type Region } from 'react-native-maps';

import { CampusPlot } from '@/components/campus/plot';
import { barrierColor } from '@/components/campus/barrier-color';
import type { CampusMapProps } from '@/components/campus/types';
import { useTokens } from '@/theme';
import { alpha } from '@/theme/tokens';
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


const toLatLng = (p: GeoPoint) => ({ latitude: p.lat, longitude: p.lon });

/** The campus map: Apple or Google Maps with the student's places, or the offline plan. */
export function CampusMap(props: CampusMapProps) {
  return MAPS_READY ? <NativeMap {...props} /> : <CampusPlot {...props} />;
}

function NativeMap({
  ref,
  pins,
  places,
  destination,
  destinationColor,
  selectedId,
  route,
  links,
  paths,
  selectedPathId,
  recording,
  marks,
  barriers,
  drawing,
  initialRegion,
  satellite,
  showsUser,
  padding,
  onSelect,
  onPathPress,
  onLongPress,
  onBarrierPress,
  onMapPress,
  onPan,
}: CampusMapProps) {
  const { mapColor } = useTokens();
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
          const pad = padding;
          if (points.length === 1) focus(points[0]);
          else if (points.length > 1) {
            map.current?.fitToCoordinates(points.map(toLatLng), {
              edgePadding: { top: 70 + (pad?.top ?? 0), right: 60 + (pad?.right ?? 0), bottom: 70 + (pad?.bottom ?? 0), left: 60 + (pad?.left ?? 0) },
              animated: true,
            });
          }
        },
        follow(point) {
          map.current?.animateCamera({ center: toLatLng(point) }, { duration: 600 });
        },
        centre: () => ({ lat: region.current.latitude, lon: region.current.longitude }),
        span: () => region.current.latitudeDelta * 111_320,
      };
    },
    [padding],
  );

  const extra = (places ?? []).filter((p) => p.id !== destination?.id);
  return (
    <MapView
      ref={map}
      style={StyleSheet.absoluteFill}
      initialRegion={initialRegion}
      mapType={satellite ? 'hybrid' : 'standard'}
      // A bright map in dark mode too, under the floating window (Google's tiles already stay light).
      userInterfaceStyle="light"
      showsUserLocation={showsUser}
      showsMyLocationButton={false}
      showsCompass
      toolbarEnabled={false}
      mapPadding={padding}
      onRegionChangeComplete={(next) => {
        region.current = next;
      }}
      onPanDrag={onPan}
      onPress={(e) => {
        if (e.nativeEvent.action === 'marker-press' || Date.now() - markerTapAt.current < 500) return;
        onSelect(undefined);
        onMapPress?.({ lat: e.nativeEvent.coordinate.latitude, lon: e.nativeEvent.coordinate.longitude });
      }}
      onLongPress={(e) => onLongPress({ lat: e.nativeEvent.coordinate.latitude, lon: e.nativeEvent.coordinate.longitude })}>
      {(paths ?? []).map((path) => (
        <Polyline
          key={`path-${path.id}`}
          coordinates={path.points.map(toLatLng)}
          strokeColor={path.flagged ? mapColor.pathFlagged : path.restricted ? mapColor.pathRestricted : mapColor.pathOnTiles}
          strokeWidth={path.id === selectedPathId ? 6 : 3}
          lineDashPattern={path.restricted ? [6, 6] : path.flagged ? [2, 6] : undefined}
          lineCap="round"
          lineJoin="round"
          zIndex={1}
          tappable={!!onPathPress}
          onPress={
            onPathPress
              ? () => {
                  markerTapAt.current = Date.now();
                  onPathPress(path.id);
                }
              : undefined
          }
        />
      ))}
      {(barriers ?? []).map((barrier) => {
        const tint = barrierColor(barrier.kind, mapColor);
        const tappable = barrier.removable && !!onBarrierPress;
        return barrier.area && barrier.points.length > 2 ? (
          <Polygon
            key={`barrier-${barrier.id}`}
            coordinates={barrier.points.map(toLatLng)}
            strokeColor={tint}
            fillColor={alpha(tint, barrier.kind === 'water' ? 0.3 : 0.18)}
            strokeWidth={barrier.removable ? 2 : 1}
            zIndex={1}
            tappable={tappable}
            onPress={
              tappable
                ? () => {
                    markerTapAt.current = Date.now();
                    onBarrierPress?.(barrier.id);
                  }
                : undefined
            }
          />
        ) : (
          <Polyline
            key={`barrier-${barrier.id}`}
            coordinates={barrier.points.map(toLatLng)}
            strokeColor={tint}
            strokeWidth={barrier.removable ? 4 : 2}
            lineDashPattern={barrier.kind === 'fence' ? [5, 5] : undefined}
            lineCap="round"
            zIndex={1}
            tappable={tappable}
            onPress={
              tappable
                ? () => {
                    markerTapAt.current = Date.now();
                    onBarrierPress?.(barrier.id);
                  }
                : undefined
            }
          />
        );
      })}
      {pins.map((pin) => (
        <Marker
          key={pin.id}
          identifier={pin.id}
          coordinate={toLatLng(pin)}
          title={pin.name}
          description={categoryInfo(pin.category).one}
          pinColor={categoryInfo(pin.category).color}
          opacity={selectedId && pin.id !== selectedId ? 0.55 : 1}
          zIndex={pin.id === selectedId ? 3 : 2}
          onPress={() => {
            markerTapAt.current = Date.now();
            onSelect(pin.id);
          }}
        />
      ))}
      {extra.map((place) => (
        <Marker
          key={place.id}
          identifier={place.id}
          coordinate={toLatLng(place)}
          title={place.name}
          description={place.kind}
          pinColor={categoryInfo(place.category).color}
          opacity={selectedId && place.id !== selectedId ? 0.45 : 0.85}
          zIndex={1}
          onPress={() => {
            markerTapAt.current = Date.now();
            onSelect(place.id);
          }}
        />
      ))}
      {destination && !destination.saved ? (
        <Marker
          key={`goal-${destination.id}`}
          identifier={destination.id}
          coordinate={toLatLng(destination)}
          title={destination.name}
          description={destination.kind}
          pinColor={destinationColor ?? categoryInfo(destination.category).color}
          zIndex={4}
          onPress={() => {
            markerTapAt.current = Date.now();
            onSelect(destination.id);
          }}
        />
      ) : null}
      {(marks ?? []).map((mark) => (
        <Marker
          key={`mark-${mark.id}`}
          identifier={mark.id}
          coordinate={toLatLng(mark.point)}
          title={mark.title}
          description={mark.description}
          pinColor={mark.color}
          zIndex={3}
          onPress={() => {
            markerTapAt.current = Date.now();
            onSelect(mark.id);
          }}
        />
      ))}
      {/* The few metres to and from the paths: thin, grey and dotted, because they aren't mapped paths. */}
      {(links ?? []).map(([from, to], i) => (
        <Polyline
          key={`link-${i}`}
          coordinates={[toLatLng(from), toLatLng(to)]}
          strokeColor={mapColor.link}
          strokeWidth={3}
          lineDashPattern={[2, 6]}
          lineCap="round"
          zIndex={4}
        />
      ))}
      {route && route.length > 1 ? (
        <Polyline coordinates={route.map(toLatLng)} strokeColor={mapColor.routeOnTiles} strokeWidth={6} lineCap="round" lineJoin="round" zIndex={5} />
      ) : null}
      {drawing && drawing.area && drawing.points.length > 2 ? (
        <Polygon coordinates={drawing.points.map(toLatLng)} strokeColor={mapColor.drawing} fillColor={alpha(mapColor.drawing, 0.18)} strokeWidth={3} zIndex={7} />
      ) : drawing && drawing.points.length > 1 ? (
        <Polyline coordinates={drawing.points.map(toLatLng)} strokeColor={mapColor.drawing} strokeWidth={4} lineCap="round" lineJoin="round" zIndex={7} />
      ) : null}
      {(drawing?.points ?? []).map((point, i) => (
        <Circle
          key={`draw-${i}`}
          center={toLatLng(point)}
          radius={i === 0 || i === (drawing?.points.length ?? 0) - 1 ? 2.5 : 1.6}
          strokeColor={mapColor.drawing}
          strokeWidth={2}
          fillColor={i === 0 ? mapColor.drawing : alpha(mapColor.drawing, 0.4)}
          zIndex={8}
        />
      ))}
      {(recording?.lines ?? []).map((line, i) =>
        line.length > 1 ? (
          <Polyline key={`walk-${i}`} coordinates={line.map(toLatLng)} strokeColor={mapColor.recording} strokeWidth={5} lineCap="round" lineJoin="round" zIndex={6} />
        ) : null,
      )}
      {(recording?.gaps ?? []).map(([from, to], i) => (
        <Polyline
          key={`walk-gap-${i}`}
          coordinates={[toLatLng(from), toLatLng(to)]}
          strokeColor={mapColor.recording}
          strokeWidth={3}
          lineDashPattern={[2, 8]}
          lineCap="round"
          zIndex={6}
        />
      ))}
    </MapView>
  );
}
