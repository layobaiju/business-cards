import { Platform } from 'react-native';

export const colors = {
  bg: '#F7F8FA',
  surface: '#FFFFFF',
  ink: '#0F172A',
  muted: '#64748B',
  border: '#E2E8F0',
  accent: '#2563EB',
  accentSoft: '#DBEAFE',
  success: '#16A34A',
  danger: '#DC2626',
  cardPalette: ['#1E293B', '#2563EB', '#7C3AED', '#0F766E', '#B45309', '#BE185D'],
};

export const radius = { sm: 8, md: 14, lg: 22, pill: 999 };
export const space = (n: number) => n * 4;

function hashOf(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h;
}

export function paletteFor(id: string): string {
  return colors.cardPalette[hashOf(id) % colors.cardPalette.length];
}

/** Printed-card finishes: paper colour, main ink, secondary ink and a metallic accent. */
export interface CardFinish {
  paper: string;
  ink: string;
  soft: string;
  accent: string;
  edge: string;
}

export const CARD_FINISHES: CardFinish[] = [
  { paper: '#FBF8F1', ink: '#1C1B19', soft: '#6B655B', accent: '#A8894E', edge: '#E8E1D2' }, // ivory
  { paper: '#1F2328', ink: '#F4F1EA', soft: '#A9A49A', accent: '#C9A96E', edge: '#1F2328' }, // charcoal
  { paper: '#14213D', ink: '#F5F3EE', soft: '#AEB5C4', accent: '#C9A96E', edge: '#14213D' }, // navy
  { paper: '#EEEDE9', ink: '#22252A', soft: '#6E7178', accent: '#8C7A5B', edge: '#DCDAD4' }, // stone
];

export function finishFor(id: string): CardFinish {
  return CARD_FINISHES[hashOf(id) % CARD_FINISHES.length];
}

/** Built-in serif face: Noto Serif on Android, Georgia on iOS. */
export const serif = Platform.select({ ios: 'Georgia', default: 'serif' });
