/**
 * Adds to app.json what can't be committed. The campus map on Android needs a Google Maps key in
 * app builds (Expo Go has its own): set GOOGLE_MAPS_API_KEY as an EAS environment variable and
 * every build and update made with it gets the key. Without it, Android builds show the offline
 * plan of the campus instead of the map. See README, "Campus map".
 */
module.exports = ({ config }) => {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  return {
    ...config,
    plugins: [...(config.plugins ?? []), ...(key ? [['react-native-maps', { androidGoogleMapsApiKey: key }]] : [])],
    extra: { ...config.extra, googleMaps: Boolean(key) },
  };
};
