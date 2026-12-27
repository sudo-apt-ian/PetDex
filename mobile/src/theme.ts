export const colors = {
  bg: '#dff2ff',
  card: '#ffffff',
  text: '#141414',
  ink: '#141414',
  ink2: '#1f2937',
  muted: '#4b5563',
  primary: '#e02424',
  primaryDark: '#b71c1c',
  secondary: '#1d4ed8',
  secondaryDark: '#1e40af',
  accent: '#f2b705',
  yellow: '#ffd43b',
  yellowSoft: '#fff3b0',
  sky: '#dff2ff',
  accentSoft: '#fff1d6',
  good: '#15803d',
  goodSoft: '#dcfce7',
  warnSoft: '#fff1d6',
  badSoft: '#fee2e2',
  border: '#141414',
  borderSoft: '#d7dde8',
  track: '#e5e7eb',
  shadow: 'rgba(20, 20, 20, 0.25)',
  typeDog: '#f97316',
  typeCat: '#3b82f6',
  typeUnknown: '#6b7280',
  rarityCommon: '#9ca3af',
  rarityUncommon: '#22c55e',
  rarityRare: '#3b82f6',
  rarityLegendary: '#f59e0b',
  statEnergy: '#ef4444',
  statFriendliness: '#f472b6',
  statGrooming: '#a855f7',
  statTrainability: '#3b82f6',
};

export const spacing = { xs: 6, sm: 10, md: 16, lg: 24, xl: 32 };
export const radius = { sm: 12, md: 16, lg: 22, xl: 28, pill: 999 };

export function typeColor(species: string): string {
  if (species === 'cat') return colors.typeCat;
  if (species === 'dog') return colors.typeDog;
  return colors.typeUnknown;
}

export function rarityColor(rarity: string): string {
  switch (rarity) {
    case 'Uncommon':
      return colors.rarityUncommon;
    case 'Rare':
      return colors.rarityRare;
    case 'Legendary':
      return colors.rarityLegendary;
    default:
      return colors.rarityCommon;
  }
}

export function statColor(key: string): string {
  switch (key) {
    case 'energy':
      return colors.statEnergy;
    case 'friendliness':
      return colors.statFriendliness;
    case 'grooming':
      return colors.statGrooming;
    case 'trainability':
      return colors.statTrainability;
    default:
      return colors.secondary;
  }
}

export function readableOn(hex: string): string {
  const h = hex.replace('#', '');
  const lin = (c: string) => {
    const v = parseInt(c, 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const L = 0.2126 * lin(h.slice(0, 2)) + 0.7152 * lin(h.slice(2, 4)) + 0.0722 * lin(h.slice(4, 6));
  const contrastWhite = 1.05 / (L + 0.05);
  const contrastDark = (L + 0.05) / 0.061;
  return contrastWhite >= contrastDark ? '#ffffff' : '#101828';
}