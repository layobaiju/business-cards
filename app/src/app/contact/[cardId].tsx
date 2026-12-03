import { Alert, ScrollView, Text } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import * as Contacts from 'expo-contacts/legacy';
import { useApp } from '../../state/appStore';
import { CardDetail } from '../../components/CardViews';
import { toNativeContact } from '../../components/nativeContact';
import { Button, styles } from '../../components/ui';
import { space } from '../../theme/theme';

export default function ContactScreen() {
  const { cardId } = useLocalSearchParams<{ cardId: string }>();
  const contact = useApp((s) => s.contacts.find((c) => c.card.cardId === cardId));
  if (!contact) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.muted}>This card no longer exists.</Text>
      </ScrollView>
    );
  }
  const fmt = (iso: string) => new Date(iso).toLocaleString();
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title: contact.card.fullName }} />
      <CardDetail card={contact.card} interactive />
      <Text style={[styles.muted, { marginTop: space(3) }]}>
        Exchanged {fmt(contact.firstExchangedAt)}
        {contact.exchangeCount > 1 ? ` · last updated ${fmt(contact.lastExchangedAt)} (${contact.exchangeCount} exchanges)` : ''}
      </Text>
      <Button
        title="Add to phone contacts"
        style={{ marginTop: space(5) }}
        onPress={() => void Contacts.presentFormAsync(null, toNativeContact(contact.card), { isNew: true })}
      />
      <Button
        variant="ghost"
        title="Delete card"
        style={{ marginTop: space(2) }}
        onPress={() =>
          Alert.alert('Delete card?', `${contact.card.fullName} will be removed from your cards.`, [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Delete',
              style: 'destructive',
              onPress: async () => {
                await useApp.getState().deleteContact(contact.card.cardId);
                router.back();
              },
            },
          ])
        }
      />
    </ScrollView>
  );
}
