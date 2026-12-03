import { useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, Switch, Text, View } from 'react-native';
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

  const toggleShare = (f: ShareableField) => void app.saveSharing({ ...app.sharing, [f]: !app.sharing[f] });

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
          <Text style={[styles.muted, { marginTop: space(4) }]}>Signed in as {app.user?.email}</Text>
          <Button
            variant="ghost"
            title="Sign out"
            onPress={async () => {
              await app.signOut();
              router.replace('/sign-in');
            }}
          />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
