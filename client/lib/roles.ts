export const ROLE_META: Record<string, { label: string; color: string; glyph: string; desc: string }> = {
  MAFIA: { label: 'Mafia', color: '#e0473a', glyph: '✦', desc: 'Eliminate the town, one night at a time.' },
  GODFATHER: { label: 'Godfather', color: '#c0392b', glyph: '✦', desc: 'Leads the family. Appears innocent.' },
  DETECTIVE: { label: 'Detective', color: '#4aa3e0', glyph: '◎', desc: 'Investigate one player each night.' },
  DOCTOR: { label: 'Doctor', color: '#3ccf7f', glyph: '✚', desc: 'Protect one player each night.' },
  CIVILIAN: { label: 'Civilian', color: '#b9ae95', glyph: '●', desc: 'Find the Mafia and vote them out.' },
  UNKNOWN: { label: 'Unknown', color: '#6d6556', glyph: '?', desc: '' },
};

export const roleMeta = (role: string | null | undefined) => ROLE_META[role ?? 'UNKNOWN'] ?? ROLE_META.UNKNOWN;

const AVATAR_COLORS = ['#d6b25a', '#e08a5a', '#c76b8f', '#8f7bd6', '#5aa6d6', '#5ac7a4', '#a7c75a', '#d6d05a'];

export function avatarColor(name: string) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) | 0;
  return AVATAR_COLORS[Math.abs(h) % AVATAR_COLORS.length];
}

export const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';
