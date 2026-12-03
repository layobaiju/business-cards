import { useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, Share, Switch, Text, View } from 'react-native';
import { api, PublicCardState } from '../api/client';
import { SharingPrefs } from '../model/card';
import { router } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { useApp } from '../state/appStore';
import { Avatar, Button, Field, styles } from '../components/ui';
import { cardSchema, FIELD_LABELS, Profile, SHAREABLE_FIELDS, ShareableField } from '../model/card';
import { newCardId } from '../storage/storage';
import { MAX_PHOTO_BYTES } from '../protocol/constants';
import { colors, space } from '../theme/theme';

type Form = Record<Exclude<keyof Profile, 'cardId'>, string>;

const TEXT_FIELDS: { key: Exclude<keyof Form, 'photo'>; label: string; keyboard?: 'email-address' | 'phone-pad' | 'url'; multiline?: boolean; placeholder?: string }[] = [
  { key: 'fullName', label: 'Full name *' },
  { key: 'jobTitle', label: 'Job title' },
  { key: 'company', label: 'Company' },
  { key: 'phone', label: 'Phone', keyboard: 'phone-pad', placeholder: '+1 555 0100' },
  { key: 'email', label: 'Email', keyboard: 'email-address' },
  { key: 'businessWebsite', label: 'Business website', keyboard: 'url', placeholder: 'https://' },
  { key: 'personalWebsite', label: 'Personal website', keyboard: 'url', placeholder: 'https://' },
  { key: 'linkedin', label: 'LinkedIn URL', keyboard: 'url', placeholder: 'https://www.linkedin.com/in/…' },
  { key: 'instagram', label: 'Instagram URL', keyboard: 'url', placeholder: 'https://instagram.com/…' },
  { key: 'bio', label: 'Short bio', multiline: true },
];

/** Profile editor + default sharing preferences + proximity / sync settings. */
export default function ProfileScreen() {
  const app = useApp();
  const p = app.profile;
  const [form, setForm] = useState<Form>(() => {
    const f = {} as Form;
    for (const k of ['fullName', ...SHAREABLE_FIELDS] as const) f[k] = (p?.[k] as string) ?? '';
    // First time: start from what they entered when signing up.
    if (!p && app.user) {
      f.fullName ||= app.user.name ?? '';
      f.email ||= app.user.email ?? '';
      f.phone ||= app.user.phone ?? '';
    }
    return f;
  });
  const [errors, setErrors] = useState<Partial<Record<keyof Form, string>>>({});
  const [saving, setSaving] = useState(false);

  const pickPhoto = async () => {
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1 });
    if (res.canceled || !res.assets[0]) return;
    // Small thumbnail so the whole card fits comfortably in one BLE transfer.
    for (const [size, q] of [[192, 0.7], [128, 0.6], [96, 0.5]] as const) {
      const out = await manipulateAsync(res.assets[0].uri, [{ resize: { width: size, height: size } }], {
        compress: q,
        format: SaveFormat.JPEG,
        base64: true,
      });
      if (out.base64 && (out.base64.length * 3) / 4 <= MAX_PHOTO_BYTES) {
        setForm((f) => ({ ...f, photo: `data:image/jpeg;base64,${out.base64}` }));
        return;
      }
    }
    Alert.alert('Photo too large', 'Please choose a different photo.');
  };

  const save = async () => {
    const candidate: Record<string, string> = { cardId: p?.cardId ?? newCardId() };
    for (const [k, v] of Object.entries(form)) if (v.trim()) candidate[k] = v.trim();
    const parsed = cardSchema.safeParse(candidate);
    if (!parsed.success) {
      const e: Partial<Record<keyof Form, string>> = {};
      for (const issue of parsed.error.issues) e[issue.path[0] as keyof Form] ??= issue.message;
      setErrors(e);
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await app.saveProfile(parsed.data);
      router.canGoBack() ? router.back() : router.replace('/');
    } finally {
      setSaving(false);
    }
  };

  // Public web link: people without the app can open it, see the fields chosen below, and save the contact.
  const [publicCard, setPublicCard] = useState<PublicCardState>();
  const [publicBusy, setPublicBusy] = useState(false);
  const [publicError, setPublicError] = useState<string>();
  useEffect(() => {
    if (p) api.getPublicCard().then((r) => setPublicCard(r.publicCard)).catch(() => undefined);
  }, [p?.cardId]);

  const updatePublic = async (enabled: boolean, fields: SharingPrefs, newLink = false) => {
    if (!p) return;
    setPublicBusy(true);
    setPublicError(undefined);
    try {
      await api.putProfile(p); // the server needs the latest card before it can publish it
      setPublicCard((await api.putPublicCard(enabled, fields, newLink)).publicCard);
    } catch (e) {
      setPublicError(e instanceof Error ? e.message : String(e));
    } finally {
      setPublicBusy(false);
    }
  };

  const toggleShare = (f: ShareableField) => {
    const next = { ...app.sharing, [f]: !app.sharing[f] };
    void app.saveSharing(next);
    if (publicCard?.enabled) void updatePublic(true, next);
  };

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: 60 }]} keyboardShouldPersistTaps="handled">
        <Pressable onPress={pickPhoto} style={{ alignItems: 'center', marginBottom: space(5) }}>
          <Avatar uri={form.photo || undefined} name={form.fullName} size={96} />
          <Text style={{ color: colors.accent, marginTop: space(2), fontWeight: '600' }}>
            {form.photo ? 'Change photo' : 'Add photo'}
          </Text>
          {form.photo ? (
            <Text style={{ color: colors.muted, marginTop: 4 }} onPress={() => setForm((f) => ({ ...f, photo: '' }))}>
              Remove
            </Text>
          ) : null}
        </Pressable>

        {TEXT_FIELDS.map((f) => (
          <Field
            key={f.key}
            label={f.label}
            value={form[f.key]}
            onChangeText={(v) => setForm((x) => ({ ...x, [f.key]: v }))}
            keyboardType={f.keyboard}
            autoCapitalize={f.keyboard ? 'none' : 'words'}
            multiline={f.multiline}
            placeholder={f.placeholder}
            error={errors[f.key]}
          />
        ))}
        <Button title="Save card" onPress={save} loading={saving} />

        <Text style={[styles.h2, { marginTop: space(8) }]}>Shared by default</Text>
        <Text style={[styles.muted, { marginBottom: space(3) }]}>
          You can still change this for each exchange. Your name is always included.
        </Text>
        <View style={styles.card}>
          {SHAREABLE_FIELDS.map((f) => (
            <View key={f} style={[styles.row, { justifyContent: 'space-between', paddingVertical: space(1.5) }]}>
              <Text style={styles.body}>{FIELD_LABELS[f]}</Text>
              <Switch value={app.sharing[f]} onValueChange={() => toggleShare(f)} />
            </View>
          ))}
        </View>

        {p ? (
          <>
            <Text style={[styles.h2, { marginTop: space(8) }]}>Web link to my card</Text>
            <Text style={[styles.muted, { marginBottom: space(3) }]}>
              For people who don't have the app: they open the link in any browser and can save you to their contacts. It shows
              your name and the fields switched on above.
            </Text>
            <View style={styles.card}>
              <View style={[styles.row, { justifyContent: 'space-between' }]}>
                <Text style={styles.body}>{publicCard?.enabled ? 'Link is on' : 'Link is off'}</Text>
                <Switch
                  value={!!publicCard?.enabled}
                  disabled={publicBusy}
                  onValueChange={(v) => void updatePublic(v, app.sharing)}
                />
              </View>
              {publicCard?.enabled && publicCard.url ? (
                <>
                  <Text selectable style={[styles.body, { color: colors.accent, marginTop: space(3) }]}>{publicCard.url}</Text>
                  <Button title="Share link" style={{ marginTop: space(3) }} onPress={() => void Share.share({ message: publicCard.url! })} />
                  <Button
                    variant="ghost"
                    title="Make a new link (old one stops working)"
                    onPress={() =>
                      Alert.alert('Make a new link?', 'Anyone with the old link will no longer see your card.', [
                        { text: 'Cancel', style: 'cancel' },
                        { text: 'New link', style: 'destructive', onPress: () => void updatePublic(true, app.sharing, true) },
                      ])
                    }
                  />
                </>
              ) : null}
              {publicError ? <Text style={styles.error}>{publicError}</Text> : null}
            </View>
          </>
        ) : null}

        <Text style={[styles.h2, { marginTop: space(8) }]}>Proximity</Text>
        <Text style={[styles.muted, { marginBottom: space(3) }]}>
          Phones connect automatically when the Bluetooth signal is stronger than this threshold. Signal strength is
          only an estimate of distance — it depends on the phone model, case and surroundings.
        </Text>
        <View style={[styles.card, styles.row, { justifyContent: 'space-between' }]}>
          <Button variant="secondary" title="−" style={{ width: 52, paddingHorizontal: 0 }} onPress={() => void app.saveSettings({ rssiThreshold: Math.max(-90, app.settings.rssiThreshold - 5) })} />
          <View style={{ alignItems: 'center' }}>
            <Text style={styles.h2}>{app.settings.rssiThreshold} dBm</Text>
            <Text style={styles.muted}>
              {app.settings.rssiThreshold >= -55 ? 'Phones almost touching' : app.settings.rssiThreshold >= -70 ? 'Close by' : 'Same room'}
            </Text>
          </View>
          <Button variant="secondary" title="+" style={{ width: 52, paddingHorizontal: 0 }} onPress={() => void app.saveSettings({ rssiThreshold: Math.min(-35, app.settings.rssiThreshold + 5) })} />
        </View>

        <View style={[styles.card, styles.row, { justifyContent: 'space-between', marginTop: space(3) }]}>
          <View style={{ flex: 1, paddingRight: space(3) }}>
            <Text style={styles.body}>Open the exchange pop-up when the app starts</Text>
            <Text style={styles.muted}>Off: tap Connect on the home screen instead.</Text>
          </View>
          <Switch value={app.settings.openOnLaunch} onValueChange={(v) => void app.saveSettings({ openOnLaunch: v })} />
        </View>

        <Text style={[styles.h2, { marginTop: space(8) }]}>Account</Text>
        <View style={[styles.card, { marginTop: space(3) }]}>
          <View style={[styles.row, { justifyContent: 'space-between' }]}>
            <View style={{ flex: 1, paddingRight: space(3) }}>
              <Text style={styles.body}>Back up received cards</Text>
              <Text style={styles.muted}>Uploads cards you received to your account so they sync across your devices.</Text>
            </View>
            <Switch
              value={app.settings.cloudSync}
              onValueChange={async (v) => {
                await app.saveSettings({ cloudSync: v });
                if (v) void app.syncContacts();
              }}
            />
          </View>
          {app.syncError ? <Text style={styles.error}>Sync: {app.syncError}</Text> : null}
          {app.entitlement ? (
            <Text style={[styles.muted, { marginTop: space(4) }]}>
              {app.entitlement.status === 'free'
                ? 'Free plan'
                : app.entitlement.status === 'trial'
                  ? `Free until ${new Date(app.entitlement.freeUntil).toLocaleDateString()}`
                  : app.entitlement.status === 'subscribed'
                    ? `Subscribed until ${new Date(app.entitlement.subscriptionUntil!).toLocaleDateString()}`
                    : 'Free period ended'}
            </Text>
          ) : null}
          <Text style={[styles.muted, { marginTop: space(2) }]}>Signed in as {app.user?.email}</Text>
          <Button
            variant="ghost"
            title="Sign out"
            onPress={async () => {
              await app.signOut();
              router.replace('/sign-in');
            }}
          />
          <Button variant="ghost" title="Delete account" style={{ marginTop: space(1) }} onPress={() => router.push('/delete-account')} />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
