import * as Contacts from 'expo-contacts/legacy';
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
