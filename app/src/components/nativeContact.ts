import { Platform } from 'react-native';
import * as Contacts from 'expo-contacts/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import { Card } from '../model/card';

export function toNativeContact(card: Card): Contacts.Contact {
  const [firstName, ...rest] = card.fullName.split(/\s+/);
  const urls = (
    [
      ['work', card.businessWebsite],
      ['homepage', card.personalWebsite],
      ['LinkedIn', card.linkedin],
      ['Instagram', card.instagram],
    ] as const
  )
    .filter(([, u]) => !!u)
    .map(([label, url]) => ({ label, url: url! }));
  return {
    contactType: Contacts.ContactTypes.Person,
    name: card.fullName,
    firstName,
    lastName: rest.join(' ') || undefined,
    company: card.company,
    jobTitle: card.jobTitle,
    phoneNumbers: card.phone ? [{ label: 'mobile', number: card.phone }] : undefined,
    emails: card.email ? [{ label: 'work', email: card.email }] : undefined,
    urlAddresses: urls.length ? urls : undefined,
  } as Contacts.Contact;
}

/**
 * Opens the phone's own "new contact" screen pre-filled with the card; the person reviews and saves it.
 * Android: the system insert-contact screen — no contacts permission needed.
 * iOS: the system contact form (expo-contacts).
 */
export async function addToPhoneContacts(card: Card) {
  if (Platform.OS === 'android') {
    const notes = [card.businessWebsite, card.personalWebsite, card.linkedin, card.instagram, card.bio].filter(Boolean).join('\n');
    const extra: Record<string, string | number> = { name: card.fullName };
    if (card.phone) {
      extra.phone = card.phone;
      extra.phone_type = 2; // ContactsContract.CommonDataKinds.Phone.TYPE_MOBILE
    }
    if (card.email) extra.email = card.email;
    if (card.company) extra.company = card.company;
    if (card.jobTitle) extra.job_title = card.jobTitle;
    if (notes) extra.notes = notes;
    await IntentLauncher.startActivityAsync('android.intent.action.INSERT', {
      data: 'content://com.android.contacts/contacts',
      extra,
    });
    return;
  }
  await Contacts.presentFormAsync(null, toNativeContact(card), { isNew: true });
}
