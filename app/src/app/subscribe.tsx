import { ScrollView, Text } from 'react-native';
import { router } from 'expo-router';
import { useApp } from '../state/appStore';
import { Button, styles } from '../components/ui';
import { space } from '../theme/theme';

/**
 * Shown when the free period has ended (only possible after billing is turned on in the admin panel).
 * In-app subscriptions (Google Play Billing) plug in here when paid plans launch.
 */
export default function Subscribe() {
  const entitlement = useApp((s) => s.entitlement);
  const ended = entitlement?.freeUntil ? new Date(entitlement.freeUntil).toLocaleDateString() : undefined;
  return (
    <ScrollView contentContainerStyle={[styles.content, { flexGrow: 1, justifyContent: 'center' }]}>
      <Text style={[styles.h1, { textAlign: 'center' }]}>Your free period has ended</Text>
      <Text style={[styles.body, { textAlign: 'center', marginTop: space(3) }]}>
        {ended ? `Your free access ended on ${ended}. ` : ''}
        Your saved cards are still here. A subscription is needed to exchange new cards.
      </Text>
      <Text style={[styles.muted, { textAlign: 'center', marginTop: space(3) }]}>Subscriptions will be available in the app soon.</Text>
      <Button
        title="Check again"
        style={{ marginTop: space(8) }}
        onPress={async () => {
          await useApp.getState().refreshEntitlement();
          if (useApp.getState().entitlement?.hasAccess) router.replace('/connect');
        }}
      />
      <Button variant="ghost" title="Close" style={{ marginTop: space(2) }} onPress={() => router.back()} />
    </ScrollView>
  );
}
