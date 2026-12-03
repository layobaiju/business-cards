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

export function paletteFor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return colors.cardPalette[h % colors.cardPalette.length];
}
