import { useEffect } from 'react';
import { FlatList, Pressable, ScrollView, Text, View } from 'react-native';
import { Redirect, router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useApp } from '../state/appStore';
import { Avatar, Button, styles } from '../components/ui';
import { CardStack, CardTile, MyCardBanner } from '../components/CardViews';
import { colors, radius, space } from '../theme/theme';

/** Opened once per app launch, so returning to Home later doesn't reopen it. */
let openedOnLaunch = false;

/** Home: "our visiting cards" with the list / compact view toggle (sketch, images 2–4). */
export default function Home() {
  const { user, profile, contacts, settings, entitlement } = useApp();

  useEffect(() => {
    void useApp.getState().syncContacts();
    void useApp.getState().refreshEntitlement();
  }, []);

  // Sketch, image 1: the app opens with the exchange pop-up; Cancel shows this screen.
  useEffect(() => {
    if (openedOnLaunch || !user || !profile || !settings.openOnLaunch) return;
    openedOnLaunch = true;
    if (!entitlement || entitlement.hasAccess) router.push('/connect');
  }, [user, profile]);

  if (!user) return <Redirect href="/sign-in" />;
  if (!profile) return <Redirect href="/profile" />;

  const toggleView = () => useApp.getState().saveSettings({ viewMode: settings.viewMode === 'list' ? 'compact' : 'list' });
  const open = (cardId: string) => router.push({ pathname: '/contact/[cardId]', params: { cardId } });
  const myCard = <MyCardBanner card={profile} onPress={() => router.push('/profile')} />;

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <View style={[styles.row, { paddingHorizontal: space(5), paddingTop: space(2), paddingBottom: space(4), gap: space(3) }]}>
        <Pressable
          accessibilityLabel={settings.viewMode === 'list' ? 'Switch to compact view' : 'Switch to list view'}
          onPress={toggleView}
          style={{ width: 40, height: 40, borderRadius: radius.sm, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', gap: 3 }}
        >
          {settings.viewMode === 'list' ? (
            [0, 1, 2].map((i) => <View key={i} style={{ width: 16, height: 2, backgroundColor: colors.ink, borderRadius: 1 }} />)
          ) : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', width: 16, gap: 2 }}>
              {[0, 1, 2, 3].map((i) => <View key={i} style={{ width: 7, height: 7, backgroundColor: colors.ink, borderRadius: 1.5 }} />)}
            </View>
          )}
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.h1}>Our visiting cards</Text>
          <Text style={styles.muted}>
            {contacts.length} saved · {settings.viewMode === 'list' ? 'List view' : 'Compact view'}
          </Text>
        </View>
        <Pressable onPress={() => router.push('/profile')} accessibilityLabel="My card">
          <Avatar uri={profile.photo} name={profile.fullName} size={40} />
        </Pressable>
      </View>

      {contacts.length === 0 ? (
        <View style={{ flex: 1, paddingHorizontal: space(5) }}>
          {myCard}
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: space(8), paddingBottom: 120 }}>
            <Text style={[styles.h2, { textAlign: 'center' }]}>No cards yet</Text>
            <Text style={[styles.muted, { textAlign: 'center', marginTop: space(2) }]}>
              Tap Connect and hold your phone close to someone else's to exchange cards.
            </Text>
          </View>
        </View>
      ) : settings.viewMode === 'list' ? (
        <FlatList
          data={contacts}
          keyExtractor={(c) => c.card.cardId}
          numColumns={2}
          ListHeaderComponent={myCard}
          columnWrapperStyle={{ gap: space(3) }}
          contentContainerStyle={{ paddingHorizontal: space(5), gap: space(3), paddingBottom: 120 }}
          renderItem={({ item }) => <CardTile contact={item} onPress={() => open(item.card.cardId)} />}
        />
      ) : (
        <ScrollView contentContainerStyle={{ paddingHorizontal: space(5), paddingBottom: 120 }}>
          {myCard}
          <CardStack contacts={contacts} onPress={(c) => open(c.card.cardId)} />
        </ScrollView>
      )}

      <View style={{ position: 'absolute', left: space(5), right: space(5), bottom: space(8) }}>
        <Button
          testID="connect"
          title="Connect"
          // While billing is off everyone has access; afterwards an expired free period shows the plans screen.
          onPress={() => router.push(entitlement && !entitlement.hasAccess ? '/subscribe' : '/connect')}
        />
      </View>
    </SafeAreaView>
  );
}
