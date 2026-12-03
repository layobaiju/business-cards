import React from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { Card, FIELD_LABELS, presentFields, SavedContact, ShareableField } from '../model/card';
import { colors, paletteFor, radius, space } from '../theme/theme';
import { Avatar, styles } from './ui';

/** Small tile used in the 2-column "list view" grid. */
export function CardTile({ contact, onPress }: { contact: SavedContact; onPress: () => void }) {
  const c = contact.card;
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        aspectRatio: 1.15,
        backgroundColor: paletteFor(c.cardId),
        borderRadius: radius.lg,
        padding: space(3.5),
        justifyContent: 'space-between',
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <Avatar uri={c.photo} name={c.fullName} size={40} />
      <View>
        <Text numberOfLines={1} style={{ color: '#fff', fontWeight: '700', fontSize: 15 }}>
          {c.fullName}
        </Text>
        <Text numberOfLines={1} style={{ color: 'rgba(255,255,255,0.75)', fontSize: 12 }}>
          {[c.jobTitle, c.company].filter(Boolean).join(' · ') || ' '}
        </Text>
      </View>
    </Pressable>
  );
}

const STACK_PEEK = 64;
const STACK_HEIGHT = 190;

/** "Compact view": wallet-style overlapping stack, newest on top. */
export function CardStack({ contacts, onPress }: { contacts: SavedContact[]; onPress: (c: SavedContact) => void }) {
  return (
    <View style={{ height: STACK_HEIGHT + STACK_PEEK * Math.max(0, contacts.length - 1) }}>
      {contacts.map((contact, i) => {
        const c = contact.card;
        return (
          <Pressable
            key={c.cardId}
            onPress={() => onPress(contact)}
            style={{
              position: 'absolute',
              top: i * STACK_PEEK,
              left: 0,
              right: 0,
              height: STACK_HEIGHT,
              backgroundColor: paletteFor(c.cardId),
              borderRadius: radius.lg,
              padding: space(4),
              shadowColor: '#000',
              shadowOpacity: 0.15,
              shadowRadius: 10,
              shadowOffset: { width: 0, height: -2 },
              elevation: 3 + i,
            }}
          >
            <View style={[styles.row, { gap: space(3) }]}>
              <Avatar uri={c.photo} name={c.fullName} size={36} />
              <View style={{ flex: 1 }}>
                <Text numberOfLines={1} style={{ color: '#fff', fontWeight: '700', fontSize: 16 }}>
                  {c.fullName}
                </Text>
                <Text numberOfLines={1} style={{ color: 'rgba(255,255,255,0.75)', fontSize: 12 }}>
                  {[c.jobTitle, c.company].filter(Boolean).join(' · ')}
                </Text>
              </View>
            </View>
            <View style={{ marginTop: space(4), gap: 2 }}>
              {c.phone ? <Text style={{ color: '#fff' }}>{c.phone}</Text> : null}
              {c.email ? <Text style={{ color: '#fff' }}>{c.email}</Text> : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

function linkFor(field: ShareableField, value: string): string | undefined {
  switch (field) {
    case 'phone':
      return `tel:${value.replace(/[^\d+]/g, '')}`;
    case 'email':
      return `mailto:${value}`;
    case 'businessWebsite':
    case 'personalWebsite':
    case 'linkedin':
    case 'instagram':
      return /^https?:\/\//i.test(value) ? value : undefined;
    default:
      return undefined;
  }
}

/** Full card with every present field; used for preview, success and contact detail. */
export function CardDetail({ card, interactive = false }: { card: Card; interactive?: boolean }) {
  const fields = presentFields(card).filter((f) => f !== 'photo');
  return (
    <View style={styles.card}>
      <View style={[styles.row, { gap: space(3), marginBottom: space(3) }]}>
        <Avatar uri={card.photo} name={card.fullName} size={60} />
        <View style={{ flex: 1 }}>
          <Text style={styles.h2}>{card.fullName}</Text>
          {card.jobTitle || card.company ? (
            <Text style={styles.muted}>{[card.jobTitle, card.company].filter(Boolean).join(' · ')}</Text>
          ) : null}
        </View>
      </View>
      {fields
        .filter((f) => f !== 'jobTitle' && f !== 'company')
        .map((f) => {
          const value = card[f] as string;
          const href = interactive ? linkFor(f, value) : undefined;
          return (
            <View key={f} style={{ paddingVertical: space(2), borderTopWidth: 1, borderTopColor: colors.border }}>
              <Text style={styles.label}>{FIELD_LABELS[f]}</Text>
              <Text
                style={[styles.body, href ? { color: colors.accent } : null]}
                onPress={href ? () => void Linking.openURL(href) : undefined}
              >
                {value}
              </Text>
            </View>
          );
        })}
    </View>
  );
}
