import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useApp } from '../state/appStore';
import { exchange } from '../exchange/controller';
import { colors } from '../theme/theme';

export default function RootLayout() {
  const ready = useApp((s) => s.ready);
  const rssi = useApp((s) => s.settings.rssiThreshold);

  useEffect(() => {
    void useApp.getState().init();
  }, []);

  useEffect(() => {
    exchange.configure({
      rssiThreshold: rssi,
      // Runs only after BOTH users approved the exchange.
      onCompleted: async (card, at) => {
        await useApp.getState().addExchangedContact(card, at);
      },
    });
  }, [rssi]);

  if (!ready) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg }}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }
  return (
    <>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShadowVisible: false, headerStyle: { backgroundColor: colors.bg }, contentStyle: { backgroundColor: colors.bg } }}>
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="sign-in" options={{ headerShown: false }} />
        <Stack.Screen name="profile" options={{ title: 'My card' }} />
        <Stack.Screen name="connect" options={{ headerShown: false, presentation: 'fullScreenModal', gestureEnabled: false }} />
        <Stack.Screen name="contact/[cardId]" options={{ title: '' }} />
      </Stack>
    </>
  );
}
