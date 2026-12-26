import { Alert, Platform } from 'react-native';

/**
 * Ask before an action that can't be undone (red button unless `destructive` is false). The web build uses the browser's confirm dialog,
 * because React Native's Alert has no buttons there.
 */
export function confirmAction(title: string, message: string, confirmLabel = 'Delete', destructive = true): Promise<boolean> {
  if (Platform.OS === 'web') {
    return Promise.resolve(typeof window !== 'undefined' && window.confirm(`${title}\n\n${message}`));
  }
  return new Promise((resolve) => {
    Alert.alert(
      title,
      message,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        { text: confirmLabel, style: destructive ? 'destructive' : 'default', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

/**
 * A message with one OK button. The web build uses the browser's alert, because React Native's
 * Alert shows nothing there.
 */
export function showNotice(title: string, message: string) {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined') window.alert(`${title}\n\n${message}`);
    return;
  }
  Alert.alert(title, message);
}
