import React from 'react';
import { Image, Linking, Pressable, StyleProp, Text, View, ViewStyle } from 'react-native';
import { Card, FIELD_LABELS, presentFields, SavedContact, ShareableField } from '../model/card';
import { CardFinish, colors, finishFor, serif, space } from '../theme/theme';
import { Avatar, styles } from './ui';

/** Standard business card proportion (3.5 Ã— 2 in). */
export const CARD_RATIO = 1.75;

const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0]!.toUpperCase())
    .join('') || '?';

/** "https://www.acme.com/" â†’ "acme.com" */
const displayUrl = (u: string) => u.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');

/** Photo if the card has one, otherwise an engraved-style monogram. */
function Mark({ card, finish, size }: { card: Card; finish: CardFinish; size: number }) {
  if (card.photo) {
    return (
      <Image
        source={{ uri: card.photo }}
        style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 1, borderColor: finish.accent }}
      />
    );
  }
  return (
    <View
      style={{
        width: size,
        height: size,
        borderWidth: 1,
        borderColor: finish.accent,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text style={{ color: finish.accent, fontFamily: serif, fontSize: size * 0.4, letterSpacing: 1 }}>{initialsOf(card.fullName)}</Text>
    </View>
  );
}

/**
 * A printed-style business card. Only the fields the person filled in are shown, so a card with
 * just a name still looks complete. `size="mini"` is the small grid version.
 */
export function BusinessCardFace({
  card,
  size = 'full',
  style,
}: {
  card: Card;
  size?: 'full' | 'mini';
  style?: StyleProp<ViewStyle>;
}) {
  const f = finishFor(card.cardId);
  const mini = size === 'mini';
  const contacts = mini
    ? []
    : [card.phone, card.email, card.businessWebsite ? displayUrl(card.businessWebsite) : undefined].filter(
        (v): v is string => !!v,
      );

  return (
    <View
      style={[
        {
          backgroundColor: f.paper,
          borderRadius: mini ? 6 : 8,
          borderWidth: 1,
          borderColor: f.edge,
          padding: mini ? space(3) : space(5),
          justifyContent: 'space-between',
          shadowColor: '#000',
          shadowOpacity: 0.12,
          shadowRadius: 8,
          shadowOffset: { width: 0, height: 3 },
          elevation: 3,
          overflow: 'hidden',
        },
        style,
      ]}
    >
      {/* Name block + mark */}
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space(3) }}>
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={{ color: f.ink, fontFamily: serif, fontSize: mini ? 14 : 21, letterSpacing: 0.3 }}>
            {card.fullName}
          </Text>
          {card.jobTitle ? (
            <Text
              numberOfLines={1}
              style={{ color: f.soft, fontSize: mini ? 9 : 11, letterSpacing: 1.2, textTransform: 'uppercase', marginTop: mini ? 2 : 4 }}
            >
              {card.jobTitle}
            </Text>
          ) : null}
        </View>
        <Mark card={card} finish={f} size={mini ? 26 : 40} />
      </View>

      {/* Hairline + company / contact details */}
      <View>
        <View style={{ height: 1, width: mini ? 24 : 36, backgroundColor: f.accent, marginBottom: mini ? space(1.5) : space(3) }} />
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: space(3) }}>
          <View style={{ flex: 1 }}>
            {card.company ? (
              <Text
                numberOfLines={mini ? 1 : 2}
                style={{ color: f.ink, fontSize: mini ? 9 : 11, fontWeight: '600', letterSpacing: 2, textTransform: 'uppercase' }}
              >
                {card.company}
              </Text>
            ) : null}
          </View>
          {contacts.length ? (
            <View style={{ alignItems: 'flex-end', maxWidth: '62%' }}>
              {contacts.map((line) => (
                <Text key={line} numberOfLines={1} style={{ color: f.soft, fontSize: 11, lineHeight: 16 }}>
                  {line}
                </Text>
              ))}
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
}

/** Small card used in the 2-column "list view" grid. */
export function CardTile({ contact, onPress }: { contact: SavedContact; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => ({ flex: 1, opacity: pressed ? 0.85 : 1 })}>
      <BusinessCardFace card={contact.card} size="mini" style={{ aspectRatio: CARD_RATIO }} />
    </Pressable>
  );
}

/** The user's own card, pinned at the top of Home. */
export function MyCardBanner({ card, onPress }: { card: Card; onPress: () => void }) {
  return (
    <View style={{ marginBottom: space(5) }}>
      <Text style={[styles.label, { marginBottom: space(2) }]}>My card</Text>
      <Pressable testID="my-card" accessibilityLabel="My card" onPress={onPress} style={({ pressed }) => ({ opacity: pressed ? 0.9 : 1 })}>
        <BusinessCardFace card={card} style={{ aspectRatio: CARD_RATIO }} />
      </Pressable>
      <Text style={[styles.label, { marginTop: space(5) }]}>Saved cards</Text>
    </View>
  );
}

const STACK_PEEK = 72;
const STACK_HEIGHT = 200;

/** "Compact view": wallet-style overlapping stack; each card's name row stays visible. */
export function CardStack({ contacts, onPress }: { contacts: SavedContact[]; onPress: (c: SavedContact) => void }) {
  return (
    <View style={{ height: STACK_HEIGHT + STACK_PEEK * Math.max(0, contacts.length - 1) }}>
      {contacts.map((contact, i) => (
        <Pressable
          key={contact.card.cardId}
          onPress={() => onPress(contact)}
          style={{ position: 'absolute', top: i * STACK_PEEK, left: 0, right: 0, height: STACK_HEIGHT, elevation: 3 + i, zIndex: i }}
        >
          <BusinessCardFace card={contact.card} style={{ flex: 1 }} />
        </Pressable>
      ))}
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
            <Text style={styles.muted}>{[card.jobTitle, card.company].filter(Boolean).join(' Â· ')}</Text>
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
