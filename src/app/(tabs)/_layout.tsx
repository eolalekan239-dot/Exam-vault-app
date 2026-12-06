import { Redirect } from 'expo-router';
import { Tabs } from 'expo-router/tabs';

import { TabBar } from '@/components/tab-bar';
import { useStore } from '@/store/app-store';

export default function TabsLayout() {
  const { data, ready } = useStore();
  if (ready && !data.profile.onboarded) return <Redirect href="/onboarding" />;

  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} />}
      screenOptions={{ headerShown: false, animation: 'fade', sceneStyle: { backgroundColor: 'transparent' } }}>
      <Tabs.Screen name="index" options={{ title: 'Home' }} />
      <Tabs.Screen name="questions" options={{ title: 'Past Questions' }} />
      <Tabs.Screen name="vault" options={{ title: 'My Vault' }} />
      <Tabs.Screen name="school-hub" options={{ title: 'School Hub' }} />
      <Tabs.Screen name="feed" options={{ title: 'Feed' }} />
    </Tabs>
  );
}
