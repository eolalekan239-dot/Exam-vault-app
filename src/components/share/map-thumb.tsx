/**
 * A shared place's map thumbnail: a still Apple or Google map around the point (Android draws
 * it as a picture, which is light in a long chat), or the drawn plan where there's no map.
 */
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import MapView, { Marker } from 'react-native-maps';

import { MAPS_READY } from '@/components/campus/campus-map';
import { MapPlan } from '@/components/share/map-plan';
import type { CampusCategory } from '@/store/types';
import { placeColor } from '@/theme/tokens';

/** About 350 m across: enough to see the buildings around it. */
const DELTA = 0.0032;

export function MapThumb({ lat, lon, category, height = 120, style }: { lat: number; lon: number; category?: CampusCategory; height?: number; style?: StyleProp<ViewStyle> }) {
  if (!MAPS_READY) return <MapPlan lat={lat} lon={lon} category={category} height={height} style={style} />;
  return (
    <View style={[styles.wrap, { height }, style]} pointerEvents="none" aria-hidden>
      <MapView
        style={StyleSheet.absoluteFill}
        liteMode
        cacheEnabled
        initialRegion={{ latitude: lat, longitude: lon, latitudeDelta: DELTA, longitudeDelta: DELTA }}
        scrollEnabled={false}
        zoomEnabled={false}
        rotateEnabled={false}
        pitchEnabled={false}
        toolbarEnabled={false}
        showsPointsOfInterests={false}
        showsCompass={false}
        showsScale={false}
        loadingEnabled={false}
        moveOnMarkerPress={false}>
        <Marker coordinate={{ latitude: lat, longitude: lon }} pinColor={placeColor[category ?? 'other']} tracksViewChanges={false} />
      </MapView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: '100%', overflow: 'hidden' },
});
