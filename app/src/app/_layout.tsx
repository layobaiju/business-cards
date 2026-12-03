import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useApp } from '../state/appStore';
import { exchange, ExchangeErrorKind, useExchange } from '../exchange/controller';
import { reportError, startTelemetry } from '../telemetry/telemetry';

/** Exchange failures worth seeing in the admin panel (not ones caused by the user's choices or settings). */
const REPORTED: ExchangeErrorKind[] = ['unsupported', 'connectFailed', 'timeout', 'interrupted', 'busy', 'protocol'];
import { colors } from '../theme/theme';

export default function RootLayout() {
  const ready = useApp((s) => s.ready);
  const rssi = useApp((s) => s.settings.rssiThreshold);

  useEffect(() => {
    void useApp.getState().init().then(() => startTelemetry());
    return useExchange.subscribe((st, prev) => {
      if (st.phase === 'error' && prev.phase !== 'error' && st.error && REPORTED.includes(st.error.kind)) {
        // Only the failure kind, the phase it failed in and a technical detail — never card contents.
        reportError(new Error(`Exchange failed: ${st.error.kind}`), { kind: st.error.kind, phase: prev.phase, detail: st.error.detail?.slice(0, 300) ?? null }, 'warning');
      }
    });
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
        <Stack.Screen
          name="connect"
          // Transparent so the pop-up sits over the home screen, as in the sketch.
          options={{ headerShown: false, presentation: 'transparentModal', animation: 'fade', gestureEnabled: false, contentStyle: { backgroundColor: 'transparent' } }}
        />
        <Stack.Screen name="contact/[cardId]" options={{ title: '' }} />
        <Stack.Screen name="delete-account" options={{ title: '' }} />
        <Stack.Screen name="subscribe" options={{ title: '' , presentation: 'modal' }} />
      </Stack>
    </>
  );
}
