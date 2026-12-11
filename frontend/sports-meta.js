export const SPORTS = [
  { id: 'all',        name: 'All Sports', short: 'ALL',   tier: 'meta',  color: 'var(--primary)' },
  { id: 'my',         name: 'My Teams',   short: '★ MY',  tier: 'meta',  color: 'var(--warning)' },
  { id: 'nfl',        name: 'NFL',        short: 'NFL',   tier: 'prime', color: 'var(--chart-1)' },
  { id: 'nba',        name: 'NBA',        short: 'NBA',   tier: 'prime', color: 'var(--chart-2)' },
  { id: 'cfb',        name: 'CFB',        short: 'CFB',   tier: 'prime', color: 'var(--chart-3)' },
  { id: 'cbb',        name: 'CBB',        short: 'CBB',   tier: 'prime', color: 'var(--chart-4)' },
  { id: 'nhl',        name: 'NHL',        short: 'NHL',   tier: 'prime', color: 'var(--chart-5)' },
  { id: 'mlb',        name: 'MLB',        short: 'MLB',   tier: 'prime', color: 'var(--chart-6)' },
  { id: 'f1',         name: 'Formula 1',  short: 'F1',    tier: 'prime', color: 'var(--error)' },
  { id: 'mma',        name: 'UFC / MMA',  short: 'MMA',   tier: 'prime', color: 'var(--accent)' },
  // Tier 2: International + North American gap-fillers
  { id: 'soccer',     name: 'Soccer',     short: 'SOC',   tier: 'tier2', color: 'var(--success)' },
  { id: 'rugby',      name: 'Rugby',      short: 'RUG',   tier: 'tier2', color: 'var(--chart-3)' },
  { id: 'cricket',    name: 'Cricket',    short: 'CRK',   tier: 'tier2', color: 'var(--chart-2)' },
  { id: 'tennis',     name: 'Tennis',     short: 'TEN',   tier: 'tier2', color: 'var(--warning)' },
  { id: 'golf',       name: 'Golf',       short: 'GOLF',  tier: 'tier2', color: 'var(--success)' },
  { id: 'afl',        name: 'AFL',        short: 'AFL',   tier: 'tier2', color: 'var(--error)' },
  { id: 'wbball',     name: "Women's BB", short: 'WBB',   tier: 'tier2', color: 'var(--chart-4)' },
  { id: 'motorsport', name: 'Motorsport', short: 'RACE',  tier: 'tier2', color: 'var(--error)' },
  { id: 'cbase',      name: 'NCAA Base',  short: 'CBASE', tier: 'tier2', color: 'var(--chart-6)' },
  { id: 'csoft',      name: 'Softball',   short: 'CSOFT', tier: 'tier2', color: 'var(--warning)' },
  { id: 'altfb',      name: 'CFL / UFL',  short: 'CFL',   tier: 'tier2', color: 'var(--chart-1)' },
  { id: 'lax',        name: 'Lacrosse',   short: 'LAX',   tier: 'tier2', color: 'var(--chart-5)' },
  { id: 'chockey',    name: 'NCAA/PWHL',    short: 'CHKY',  tier: 'tier2', color: 'var(--chart-5)' },
  { id: 'vball',      name: 'Volleyball',   short: 'VBALL', tier: 'tier2', color: 'var(--accent)' },
  { id: 'gleague',    name: 'G League',     short: 'GLG',   tier: 'tier2', color: 'var(--chart-2)' },
  { id: 'milb',       name: 'MiLB',         short: 'MiLB',  tier: 'tier2', color: 'var(--chart-6)' },
  { id: 'fhockey',    name: 'Field Hockey', short: 'FHKY',  tier: 'tier2', color: 'var(--success)' },
  { id: 'wpolo',      name: 'Water Polo',   short: 'WPOLO', tier: 'tier2', color: 'var(--chart-5)' },
  { id: 'ppv',        name: 'Live Events',  short: 'PPV',   tier: 'tier2', color: 'var(--warning)' }
];

export function isTier2Sport(id) {
  const m = SPORTS.find((s) => s.id === id);
  return Boolean(m && m.tier === 'tier2');
}
