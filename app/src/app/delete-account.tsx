import { useState } from 'react';
import { Alert, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { useApp } from '../state/appStore';
import { ApiError, OfflineError } from '../api/client';
import { Button, styles } from '../components/ui';
import { colors, radius, space } from '../theme/theme';

/** Same keys as the server (backend/src/routes/deleteAccount.ts). */
const REASONS: [string, string][] = [
  ['not_useful', "I don't need it anymore"],
  ['exchange_problems', "Exchanging cards didn't work well"],
  ['hard_to_use', 'The app is hard to use'],
  ['privacy', 'Privacy concerns'],
  ['other_app', "I'm using a different app"],
  ['testing', 'I was just trying it out'],
  ['other', 'Other'],
];

/** In-app account deletion (required by Google Play and the App Store): one quick question, then delete. */
export default function DeleteAccount() {
  const [reason, setReason] = useState<string>();
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const confirmDelete = () => {
    if (!reason) return setError('Please choose one answer.');
    Alert.alert('Delete your account?', 'This permanently deletes your account, your card and your saved cards. This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          setError(undefined);
          try {
            await useApp.getState().deleteAccount(reason, comment.trim() || undefined);
            router.dismissAll();
            router.replace('/sign-in');
            Alert.alert('Account deleted', 'Your account and data have been deleted.');
          } catch (e) {
            setError(e instanceof OfflineError ? 'No internet connection. Connect to the internet and try again.' : e instanceof ApiError ? e.message : String(e));
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  };

  return (
    <ScrollView contentContainerStyle={[styles.content, { paddingBottom: 60 }]} keyboardShouldPersistTaps="handled">
      <Text style={styles.h1}>Delete account</Text>
      <Text style={[styles.body, { marginTop: space(2) }]}>
        Deleting your account removes your sign-in, your card, your public card link and all cards you received, from this phone and from our server.
        Cards you already gave to other people stay on their phones.
      </Text>

      <Text style={[styles.h2, { marginTop: space(6) }]}>Why are you leaving?</Text>
      <Text style={[styles.muted, { marginBottom: space(3) }]}>Choose one. It helps us improve.</Text>
      <View style={{ gap: space(2) }}>
        {REASONS.map(([key, label]) => {
          const selected = reason === key;
          return (
            <Pressable
              key={key}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              onPress={() => {
                setReason(key);
                setError(undefined);
              }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: space(3),
                padding: space(3.5),
                borderRadius: radius.md,
                borderWidth: selected ? 2 : 1,
                borderColor: selected ? colors.accent : colors.border,
                backgroundColor: colors.surface,
              }}
            >
              <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: selected ? colors.accent : colors.muted, alignItems: 'center', justifyContent: 'center' }}>
                {selected ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent }} /> : null}
              </View>
              <Text style={styles.body}>{label}</Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={[styles.label, { marginTop: space(5) }]}>ANYTHING ELSE? (OPTIONAL)</Text>
      <TextInput
        value={comment}
        onChangeText={setComment}
        maxLength={500}
        multiline
        placeholder="Tell us more"
        placeholderTextColor={colors.muted}
        style={{ minHeight: 80, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: space(3), color: colors.ink, backgroundColor: colors.surface, textAlignVertical: 'top', marginTop: space(2) }}
      />

      {error ? <Text style={[styles.error, { marginTop: space(3) }]}>{error}</Text> : null}
      <Button variant="danger" title="Delete my account" loading={busy} onPress={confirmDelete} style={{ marginTop: space(6) }} />
      <Button variant="ghost" title="Keep my account" onPress={() => router.back()} style={{ marginTop: space(2) }} />
    </ScrollView>
  );
}
