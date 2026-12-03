import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Linking, Pressable, ScrollView, Switch, Text, View } from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Contacts from 'expo-contacts/legacy';
import { toNativeContact } from '../components/nativeContact';
import { useApp } from '../state/appStore';
import { exchange, ExchangeErrorKind, useExchange } from '../exchange/controller';
import { proximityLabel } from '../ble/proximity';
import { Avatar, Button, Pill, PulseRings, styles } from '../components/ui';
import { CardDetail } from '../components/CardViews';
import { buildSharedCard, FIELD_LABELS, SHAREABLE_FIELDS, SharingPrefs } from '../model/card';
import { colors, radius, space } from '../theme/theme';

/**
 * The whole proximity exchange lives on this one screen; the view follows the controller phase:
 * A Connect → B Nearby → D Share selection → C Approval → E Success, or F Error.
 */
export default function ConnectScreen() {
  const phase = useExchange((s) => s.phase);

  // Leaving the screen always stops scanning/advertising and cancels any open session.
  useEffect(() => () => void exchange.cancel(), []);

  const close = () => {
    void exchange.cancel();
    router.back();
  };

  return (
    <SafeAreaView style={styles.screen}>
      {phase === 'idle' || phase === 'starting' ? <ReadyView /> : null}
      {phase === 'discovering' || phase === 'connecting' || phase === 'handshaking' ? <SearchingView onCancel={close} /> : null}
      {phase === 'secured' ? <ShareSelectView onCancel={close} /> : null}
      {phase === 'waitingPeerCard' ? <WaitingView text="Waiting for the other person to choose what to share…" onCancel={close} /> : null}
      {phase === 'reviewing' ? <ApprovalView /> : null}
      {phase === 'waitingPeerDecision' ? <WaitingView text="Waiting for the other person to accept…" onCancel={close} /> : null}
      {phase === 'completed' ? <SuccessView /> : null}
      {phase === 'error' ? <ErrorView onClose={close} /> : null}
    </SafeAreaView>
  );
}

// ---------------------------------------------------------------- A. Connect

function ReadyView() {
  const profile = useApp((s) => s.profile)!;
  const starting = useExchange((s) => s.phase === 'starting');
  return (
    <View style={[styles.content, { flex: 1, justifyContent: 'space-between' }]}>
      <Pressable onPress={() => router.back()} hitSlop={12}>
        <Text style={{ color: colors.muted, fontSize: 16 }}>Close</Text>
      </Pressable>
      <View style={{ alignItems: 'center' }}>
        <Avatar uri={profile.photo} name={profile.fullName} size={112} />
        <Text style={[styles.h1, { marginTop: space(4) }]}>{profile.fullName}</Text>
        {profile.jobTitle || profile.company ? (
          <Text style={styles.muted}>{[profile.jobTitle, profile.company].filter(Boolean).join(' · ')}</Text>
        ) : null}
        <Text style={[styles.body, { textAlign: 'center', marginTop: space(8), color: colors.muted }]}>
          Bring your phone close to another device to exchange contact information.
        </Text>
        <View style={{ marginTop: space(4) }}>
          <Pill text={starting ? 'Starting Bluetooth…' : 'Ready'} tone={starting ? 'accent' : 'muted'} />
        </View>
      </View>
      <Button testID="start-connect" title="Connect" loading={starting} onPress={() => void exchange.start(introName(profile.fullName))} />
    </View>
  );
}

function introName(fullName: string) {
  // Only the first name is revealed before anyone consents to share a card.
  return fullName.trim().split(/\s+/)[0] ?? 'Someone';
}

// ---------------------------------------------------------------- B. Searching / nearby

function SearchingView({ onCancel }: { onCancel: () => void }) {
  const profile = useApp((s) => s.profile)!;
  const { phase, nearby, rssiThreshold, waitingForPeer, advertising, error } = useExchange();
  const status =
    phase === 'connecting'
      ? 'Connecting…'
      : phase === 'handshaking'
        ? 'Securing connection…'
        : waitingForPeer
          ? 'Phone detected — hold them together…'
          : nearby.length > 0
            ? 'Bring the phones closer, or pick one below'
            : 'Looking for nearby phones…';

  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <PulseRings size={260}>
          <Avatar uri={profile.photo} name={profile.fullName} size={96} />
        </PulseRings>
        <Text style={[styles.h2, { marginTop: space(4), textAlign: 'center', paddingHorizontal: space(6) }]}>{status}</Text>
        {!advertising ? (
          <Text style={[styles.muted, { textAlign: 'center', paddingHorizontal: space(8), marginTop: space(2) }]}>
            This phone can't be discovered by others, but it can still find and connect to them.
          </Text>
        ) : null}
        {error?.kind === 'connectFailed' ? (
          <Text style={[styles.error, { marginTop: space(2) }]}>Couldn't connect. Still searching…</Text>
        ) : null}
      </View>

      {/* Bottom sheet, like the OS "Ready to scan" pop-up in the sketch. */}
      <View style={{ backgroundColor: colors.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: space(5), borderWidth: 1, borderColor: colors.border, maxHeight: 360 }}>
        <Text style={styles.label}>NEARBY</Text>
        <ScrollView style={{ maxHeight: 200 }}>
          {nearby.length === 0 ? (
            <Text style={[styles.muted, { paddingVertical: space(3) }]}>No phones found yet. The other person must also tap Connect.</Text>
          ) : (
            nearby.map((d) => (
              <View key={d.tokenHex} style={[styles.row, { paddingVertical: space(2.5), gap: space(3) }]}>
                <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: colors.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
                  <Text>📱</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.body}>Phone {d.tokenHex.slice(-4).toUpperCase()}</Text>
                  <Text style={styles.muted}>
                    {proximityLabel(d.rssi, rssiThreshold)} · {d.rssi} dBm (estimate)
                  </Text>
                </View>
                <Button
                  variant="secondary"
                  title="Connect"
                  style={{ height: 38, paddingHorizontal: space(4) }}
                  disabled={phase !== 'discovering'}
                  onPress={() => void exchange.connect(d.tokenHex)}
                />
              </View>
            ))
          )}
        </ScrollView>
        <Button variant="secondary" title="Cancel" onPress={onCancel} style={{ marginTop: space(3) }} />
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- D. Share selection

function VerificationBanner() {
  const { peerName, verificationCode } = useExchange();
  return (
    <View style={[styles.card, { alignItems: 'center', marginBottom: space(4) }]}>
      <Pill text="Secure connection" tone="success" />
      <Text style={[styles.h2, { marginTop: space(2) }]}>Connected with {peerName}</Text>
      <Text style={[styles.muted, { marginTop: space(1), textAlign: 'center' }]}>Make sure both phones show the same code</Text>
      <Text style={{ fontSize: 30, fontWeight: '700', letterSpacing: 6, color: colors.ink, marginTop: space(1) }}>
        {verificationCode?.replace(/(\d{3})(\d{3})/, '$1 $2')}
      </Text>
    </View>
  );
}

function ShareSelectView({ onCancel }: { onCancel: () => void }) {
  const profile = useApp((s) => s.profile)!;
  const defaults = useApp((s) => s.sharing);
  const available = SHAREABLE_FIELDS.filter((f) => typeof profile[f] === 'string' && profile[f]!.trim() !== '');
  const [selected, setSelected] = useState<SharingPrefs>(defaults);
  const [busy, setBusy] = useState(false);
  const card = useMemo(() => buildSharedCard(profile, selected), [profile, selected]);

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <VerificationBanner />
      <Text style={styles.h2}>Choose what to share</Text>
      <Text style={[styles.muted, { marginBottom: space(3) }]}>Nothing is sent until you tap Share. Your name is always included.</Text>
      <View style={styles.card}>
        {available.map((f) => (
          <View key={f} style={[styles.row, { justifyContent: 'space-between', paddingVertical: space(1.5) }]}>
            <View style={{ flex: 1, paddingRight: space(3) }}>
              <Text style={styles.body}>{FIELD_LABELS[f]}</Text>
              {f !== 'photo' ? (
                <Text numberOfLines={1} style={styles.muted}>
                  {profile[f]}
                </Text>
              ) : null}
            </View>
            <Switch value={selected[f]} onValueChange={(v) => setSelected((s) => ({ ...s, [f]: v }))} />
          </View>
        ))}
        {available.length === 0 ? <Text style={styles.muted}>Only your name will be shared. Add details in My card.</Text> : null}
      </View>
      <Button
        title={`Share my card (${Object.keys(card).length - 1} fields)`}
        loading={busy}
        style={{ marginTop: space(5) }}
        onPress={async () => {
          setBusy(true);
          try {
            await exchange.shareCard(card);
          } finally {
            setBusy(false);
          }
        }}
      />
      <Button variant="ghost" title="Don't share" onPress={onCancel} style={{ marginTop: space(2) }} />
    </ScrollView>
  );
}

// ---------------------------------------------------------------- C. Approval

function ApprovalView() {
  const peerCard = useExchange((s) => s.peerCard)!;
  const [busy, setBusy] = useState<'accept' | 'decline'>();
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <VerificationBanner />
      <Text style={styles.h2}>{peerCard.fullName} wants to share</Text>
      <Text style={[styles.muted, { marginBottom: space(3) }]}>Preview their card. It is only saved if you both accept.</Text>
      <CardDetail card={peerCard} />
      <View style={[styles.row, { gap: space(3), marginTop: space(5) }]}>
        <Button
          variant="secondary"
          title="Decline"
          style={{ flex: 1 }}
          loading={busy === 'decline'}
          disabled={!!busy}
          onPress={async () => {
            setBusy('decline');
            await exchange.decide(false);
            router.back();
          }}
        />
        <Button
          title="Accept"
          style={{ flex: 1 }}
          loading={busy === 'accept'}
          disabled={!!busy}
          onPress={async () => {
            setBusy('accept');
            await exchange.decide(true);
          }}
        />
      </View>
    </ScrollView>
  );
}

function WaitingView({ text, onCancel }: { text: string; onCancel: () => void }) {
  return (
    <View style={[styles.content, { flex: 1, justifyContent: 'center', alignItems: 'center' }]}>
      <ActivityIndicator size="large" color={colors.accent} />
      <Text style={[styles.body, { marginTop: space(4), textAlign: 'center' }]}>{text}</Text>
      <Button variant="ghost" title="Cancel" onPress={onCancel} style={{ marginTop: space(6) }} />
    </View>
  );
}

// ---------------------------------------------------------------- E. Success

function SuccessView() {
  const profile = useApp((s) => s.profile)!;
  const { peerCard, completedAt } = useExchange();
  const scale = useRef(new Animated.Value(0.4)).current;
  const [savedToPhone, setSavedToPhone] = useState(false);
  useEffect(() => {
    Animated.spring(scale, { toValue: 1, friction: 4, useNativeDriver: true }).start();
  }, []);
  if (!peerCard) return null;

  const addToPhone = async () => {
    // Opens the system "new contact" form pre-filled; the user confirms (or cancels) in the OS UI.
    await Contacts.presentFormAsync(null, toNativeContact(peerCard), { isNew: true });
    setSavedToPhone(true);
  };

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={{ alignItems: 'center', marginVertical: space(4) }}>
        <View style={[styles.row, { gap: -14 }]}>
          <Avatar uri={profile.photo} name={profile.fullName} size={72} />
          <Animated.View style={{ transform: [{ scale }], zIndex: 2, marginHorizontal: -10 }}>
            <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.success, alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: colors.bg }}>
              <Text style={{ color: '#fff', fontSize: 20, fontWeight: '700' }}>✓</Text>
            </View>
          </Animated.View>
          <Avatar uri={peerCard.photo} name={peerCard.fullName} size={72} />
        </View>
        <Text style={[styles.h1, { marginTop: space(4) }]}>Cards exchanged</Text>
        <Text style={styles.muted}>
          {profile.fullName.split(' ')[0]} & {peerCard.fullName.split(' ')[0]} ·{' '}
          {completedAt ? new Date(completedAt).toLocaleString() : ''}
        </Text>
      </View>
      <CardDetail card={peerCard} interactive />
      <Text style={[styles.muted, { marginTop: space(2) }]}>Saved to your cards in this app.</Text>
      <Button
        title="Open contact"
        style={{ marginTop: space(5) }}
        onPress={() => router.replace({ pathname: '/contact/[cardId]', params: { cardId: peerCard.cardId } })}
      />
      <Button variant="secondary" title={savedToPhone ? 'Opened phone contacts' : 'Add to phone contacts'} style={{ marginTop: space(3) }} onPress={addToPhone} />
      <Button variant="ghost" title="Done" style={{ marginTop: space(2) }} onPress={() => router.back()} />
    </ScrollView>
  );
}

// ---------------------------------------------------------------- F. Errors

const ERRORS: Record<ExchangeErrorKind, { title: string; body: string; action?: 'settings' | 'retry' }> = {
  unsupported: { title: 'Not supported', body: "This phone can't run Bluetooth Low Energy exchanges." },
  bluetoothOff: { title: 'Bluetooth is off', body: 'Turn on Bluetooth, then try again.', action: 'retry' },
  permissionDenied: { title: 'Permission needed', body: 'Allow "Nearby devices" (Bluetooth) so the app can find the other phone. We never use your location.', action: 'retry' },
  permissionBlocked: { title: 'Permission blocked', body: 'Open Settings → Permissions and allow "Nearby devices" for this app.', action: 'settings' },
  locationOff: { title: 'Turn on Location', body: 'On Android 11 and older, the system requires Location to be on to find Bluetooth devices. The app does not read your location.', action: 'settings' },
  noDevices: { title: 'No one nearby', body: 'Make sure the other person has the app open and has tapped Connect, then hold the phones close together.', action: 'retry' },
  connectFailed: { title: "Couldn't connect", body: 'Hold the phones closer and try again.', action: 'retry' },
  timeout: { title: 'Timed out', body: 'The exchange took too long and was stopped. Nothing was saved.', action: 'retry' },
  interrupted: { title: 'Connection lost', body: 'The phones moved apart or Bluetooth was interrupted. Nothing was saved.', action: 'retry' },
  declinedByPeer: { title: 'Declined', body: 'The other person declined the exchange. Nothing was saved.' },
  cancelledByPeer: { title: 'Cancelled', body: 'The other person cancelled. Nothing was saved.' },
  busy: { title: 'Phone is busy', body: 'The other phone is already exchanging with someone else. Try again in a moment.', action: 'retry' },
  protocol: { title: 'Something went wrong', body: 'The connection could not be verified. Nothing was saved.', action: 'retry' },
  backgrounded: { title: 'Exchange stopped', body: 'Keep the app open on both phones until the exchange finishes.', action: 'retry' },
};

function ErrorView({ onClose }: { onClose: () => void }) {
  const error = useExchange((s) => s.error);
  const profile = useApp((s) => s.profile)!;
  const info = ERRORS[error?.kind ?? 'protocol'];
  return (
    <View style={[styles.content, { flex: 1, justifyContent: 'center' }]}>
      <Text style={[styles.h1, { textAlign: 'center' }]}>{info.title}</Text>
      <Text style={[styles.body, { textAlign: 'center', color: colors.muted, marginTop: space(3) }]}>{info.body}</Text>
      {__DEV__ && error?.detail ? <Text style={[styles.muted, { textAlign: 'center', marginTop: space(2) }]}>{error.detail}</Text> : null}
      <View style={{ marginTop: space(8), gap: space(3) }}>
        {info.action === 'retry' ? <Button title="Try again" onPress={() => void exchange.start(introName(profile.fullName))} /> : null}
        {info.action === 'settings' ? <Button title="Open settings" onPress={() => void Linking.openSettings()} /> : null}
        <Button variant="secondary" title="Close" onPress={onClose} />
      </View>
    </View>
  );
}
