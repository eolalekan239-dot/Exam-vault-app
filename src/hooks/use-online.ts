import { useNetworkState } from 'expo-network';

/**
 * Whether the phone can reach the internet. Unknown counts as online, so nothing is blocked
 * while the phone is still checking; requests that then fail show their own offline message.
 * https://docs.expo.dev/versions/v58.0.0/sdk/network/
 */
export function useOnline() {
  const state = useNetworkState();
  return state.isConnected !== false && state.isInternetReachable !== false;
}
