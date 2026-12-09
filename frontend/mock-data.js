export const SPORTS = [
  { id: 'all', name: 'All Sports', short: 'ALL', color: 'var(--primary)' },
  { id: 'my',  name: 'My Teams',   short: '★ MY', color: 'var(--warning)' },
  { id: 'nfl', name: 'NFL',        short: 'NFL', color: 'var(--chart-1)' },
  { id: 'nba', name: 'NBA',        short: 'NBA', color: 'var(--chart-2)' },
  { id: 'cfb', name: 'CFB',        short: 'CFB', color: 'var(--chart-3)' },
  { id: 'cbb', name: 'CBB',        short: 'CBB', color: 'var(--chart-4)' },
  { id: 'nhl', name: 'NHL',        short: 'NHL', color: 'var(--chart-5)' },
  { id: 'mlb', name: 'MLB',        short: 'MLB', color: 'var(--chart-6)' },
  { id: 'f1',  name: 'Formula 1',  short: 'F1',  color: 'var(--error)' },
  { id: 'mma', name: 'UFC / MMA',  short: 'MMA', color: 'var(--accent)' }
];

export const MOCK_GAMES = [
  {
    id: 'nfl-den-kc', sport: 'nfl', state: 'in', inBreak: false, isFavorite: true, favLabel: 'Denver Broncos',
    away: { abbr: 'DEN', name: 'Denver Broncos', score: 24, record: '9-4', rank: null, isFav: true },
    home: { abbr: 'KC',  name: 'Kansas City Chiefs', score: 21, record: '11-2', rank: null, isFav: false },
    clock: 'Q3 · 6:42', gameProgress: 64, htReturnMin: 11,
    note: 'Monday Night Football · AFC West Rivalry',
    stakes: 'Rivalry / Div Lead', tier: 'marquee', redditComments: 6420,
    breakdown: { base: 100, fav: 250, conf: 10, stakes: 30, quality: 40, crunch: 28, blowout: 0, buzz: 15, pregame: 0 },
    streams: [
      { id: 'ch-espn', name: 'ESPN', quality: '1080p60', bitrate: '8.9 Mbps', tier: 'curated', note: 'Primary Linear · VictoriaMetrics UP' },
      { id: 'ch-abc7', name: 'ABC 7 Denver', quality: '1080p60', bitrate: '8.4 Mbps', tier: 'curated', note: 'Denver Local EPG verified' },
      { id: 'raw-nfl1', name: 'US| NFL Network Alt', quality: '1080p60', bitrate: '7.6 Mbps', tier: 'raw', note: 'Tier 2 Raw PPV Backup' }
    ]
  },
  {
    id: 'nba-lal-den', sport: 'nba', state: 'in', inBreak: true, breakLeft: '08:42', isFavorite: true, favLabel: 'Denver Nuggets',
    away: { abbr: 'LAL', name: 'LA Lakers', score: 58, record: '15-9', rank: null, isFav: false },
    home: { abbr: 'DEN', name: 'Denver Nuggets', score: 61, record: '17-6', rank: null, isFav: true },
    clock: 'HALFTIME', gameProgress: 50, htReturnMin: 13,
    note: 'Western Conference Marquee · Ball Arena',
    stakes: 'Regular Season', tier: 'marquee', redditComments: 3890,
    breakdown: { base: 80, fav: 250, conf: 0, stakes: 0, quality: 40, crunch: 0, blowout: 0, buzz: 12, pregame: 0 },
    streams: [
      { id: 'ch-alt', name: 'Altitude Sports', quality: '1080p60', bitrate: '8.6 Mbps', tier: 'curated', note: 'Preferred Denver Feed' },
      { id: 'ch-tnt', name: 'TNT', quality: '1080p60', bitrate: '8.2 Mbps', tier: 'curated', note: 'National Broadcast' },
      { id: 'raw-nba2', name: 'US| NBA League Pass 04', quality: '1080p60', bitrate: '7.8 Mbps', tier: 'raw', note: 'Tier 2 Raw Fallback' }
    ]
  },
  {
    id: 'nhl-col-dal', sport: 'nhl', state: 'in', inBreak: false, isFavorite: true, favLabel: 'Colorado Avalanche',
    away: { abbr: 'COL', name: 'Colorado Avalanche', score: 3, record: '19-8-1', rank: null, isFav: true },
    home: { abbr: 'DAL', name: 'Dallas Stars', score: 3, record: '18-8-2', rank: null, isFav: false },
    clock: '3RD · 4:15', gameProgress: 93, htReturnMin: 16,
    note: 'Central Division Tied Late · Crunch Time',
    stakes: 'Regular Season', tier: 'marquee', redditComments: 1940,
    breakdown: { base: 50, fav: 250, conf: 0, stakes: 0, quality: 40, crunch: 33, blowout: 0, buzz: 6, pregame: 0 },
    streams: [
      { id: 'ch-alt2', name: 'Altitude Sports 2', quality: '1080p60', bitrate: '8.5 Mbps', tier: 'curated', note: 'Preferred Avs Feed' },
      { id: 'raw-nhl1', name: 'US| NHL Center Ice 07', quality: '1080p60', bitrate: '7.4 Mbps', tier: 'raw', note: 'Tier 2 Raw Feed' }
    ]
  },
  {
    id: 'cbb-pur-msu', sport: 'cbb', state: 'in', inBreak: false, isFavorite: true, favLabel: 'Purdue Basketball',
    away: { abbr: 'PUR', name: 'Purdue Boilermakers', score: 68, record: '9-1', rank: 4, isFav: true },
    home: { abbr: 'MSU', name: 'Michigan State', score: 66, record: '8-2', rank: 11, isFav: false },
    clock: '2ND · 3:18', gameProgress: 92, htReturnMin: 13,
    note: 'Top-15 Big Ten Clash · Final 4 Minutes',
    stakes: 'Big Ten Rivalry', tier: 'marquee', redditComments: 2710,
    breakdown: { base: 60, fav: 200, conf: 8, stakes: 30, quality: 40, crunch: 31, blowout: 0, buzz: 10, pregame: 0 },
    streams: [
      { id: 'ch-btn', name: 'Big Ten Network', quality: '1080p60', bitrate: '8.3 Mbps', tier: 'curated', note: 'Preferred BTN Feed' },
      { id: 'raw-btnp', name: 'US| BTN+ Event 02', quality: '720p60', bitrate: '5.8 Mbps', tier: 'raw', note: 'Tier 2 Raw Backup' }
    ]
  },
  {
    id: 'cbb-colo-byu', sport: 'cbb', state: 'in', inBreak: false, isFavorite: true, favLabel: 'Colorado Buffaloes',
    away: { abbr: 'BYU', name: 'BYU Cougars', score: 31, record: '7-2', rank: 23, isFav: false },
    home: { abbr: 'COLO', name: 'Colorado Buffaloes', score: 28, record: '8-2', rank: null, isFav: true },
    clock: '1ST · 8:10', gameProgress: 30, htReturnMin: 13,
    note: 'Big 12 Matchup · ESPN+ Streaming Exclusive',
    stakes: 'Regular Season', tier: 'good', redditComments: 410,
    breakdown: { base: 60, fav: 150, conf: 0, stakes: 0, quality: 25, crunch: 6, blowout: 0, buzz: 2, pregame: 0 },
    streams: [
      { id: 'raw-espnp', name: 'US| ESPN+ 14 (COLO vs BYU)', quality: '1080p60', bitrate: '7.9 Mbps', tier: 'raw', note: 'Auto-resolved Tier 2 Raw PPV' }
    ]
  },
  {
    id: 'cfb-ore-osu', sport: 'cfb', state: 'in', inBreak: false, isFavorite: false, favLabel: '',
    away: { abbr: 'OSU', name: 'Ohio State', score: 24, record: '11-1', rank: 2, isFav: false },
    home: { abbr: 'ORE', name: 'Oregon Ducks', score: 27, record: '12-0', rank: 1, isFav: false },
    clock: 'Q4 · 5:10', gameProgress: 91, htReturnMin: 18,
    note: 'Big Ten Championship · #1 vs #2',
    stakes: 'Conf Championship', tier: 'marquee', redditComments: 9100,
    breakdown: { base: 70, fav: 0, conf: 8, stakes: 30, quality: 40, crunch: 27, blowout: 0, buzz: 13, pregame: 0 },
    streams: [
      { id: 'ch-fox31', name: 'FOX 31 Denver', quality: '1080p60', bitrate: '8.7 Mbps', tier: 'curated', note: 'Major Broadcast' },
      { id: 'ch-fs1', name: 'FOX 4K HDR', quality: '4K60', bitrate: '16.2 Mbps', tier: 'curated', note: 'UHD Linear Feed' }
    ]
  },
  {
    id: 'nba-bos-okc', sport: 'nba', state: 'in', inBreak: false, isFavorite: false, favLabel: '',
    away: { abbr: 'BOS', name: 'Boston Celtics', score: 112, record: '19-4', rank: null, isFav: false },
    home: { abbr: 'OKC', name: 'OKC Thunder', score: 111, record: '18-5', rank: null, isFav: false },
    clock: 'Q4 · 1:52', gameProgress: 96, htReturnMin: 13,
    note: 'NBA Cup Quarterfinal · 1-Point Game',
    stakes: 'NBA Cup', tier: 'marquee', redditComments: 5200,
    breakdown: { base: 80, fav: 0, conf: 0, stakes: 15, quality: 40, crunch: 35, blowout: 0, buzz: 14, pregame: 0 },
    streams: [
      { id: 'ch-tnt2', name: 'TNT', quality: '1080p60', bitrate: '8.2 Mbps', tier: 'curated', note: 'Cable National' },
      { id: 'raw-nba9', name: 'US| NBA League Pass 09', quality: '1080p60', bitrate: '7.8 Mbps', tier: 'raw', note: 'Tier 2 Raw Feed' }
    ]
  },
  {
    id: 'mma-ufc-311', sport: 'mma', state: 'in', inBreak: false, isFavorite: false, favLabel: '',
    away: { abbr: 'TOP', name: 'Ilia Topuria', score: 2, record: '16-0', rank: 1, isFav: false },
    home: { abbr: 'VOL', name: 'A. Volkanovski', score: 1, record: '26-4', rank: 2, isFav: false },
    clock: 'R3 · 3:12', gameProgress: 56, htReturnMin: 0,
    note: 'UFC Championship Main Event · PPV',
    stakes: 'Title Fight', tier: 'marquee', redditComments: 4820,
    breakdown: { base: 25, fav: 0, conf: 0, stakes: 80, quality: 40, crunch: 18, blowout: 0, buzz: 11, pregame: 0 },
    streams: [
      { id: 'raw-ufc1', name: 'US| UFC PPV 01 (FHD)', quality: '1080p60', bitrate: '8.4 Mbps', tier: 'raw', note: 'Tier 2 Raw PPV · Dream42 4h sync' },
      { id: 'raw-ufc2', name: 'US| UFC PPV 02 (Backup)', quality: '1080p30', bitrate: '5.5 Mbps', tier: 'raw', note: 'Fallback Mirror' }
    ]
  },
  {
    id: 'nfl-buf-bal', sport: 'nfl', state: 'pre', inBreak: false, isFavorite: false, favLabel: '',
    away: { abbr: 'BUF', name: 'Buffalo Bills', score: 0, record: '10-3', rank: null, isFav: false },
    home: { abbr: 'BAL', name: 'Baltimore Ravens', score: 0, record: '9-4', rank: null, isFav: false },
    clock: 'PREGAME · 12m', gameProgress: 0, htReturnMin: 11,
    note: 'AFC Contenders · Eligible in 15m Pregame Window',
    stakes: 'Regular Season', tier: 'marquee', redditComments: 1850,
    breakdown: { base: 100, fav: 0, conf: 10, stakes: 0, quality: 40, crunch: 0, blowout: 0, buzz: 9, pregame: -20 },
    streams: [
      { id: 'ch-nfln', name: 'NFL Network', quality: '1080p60', bitrate: '8.4 Mbps', tier: 'curated', note: 'Curated Linear' },
      { id: 'raw-prime', name: 'US| Prime TNF Mirror', quality: '1080p60', bitrate: '8.0 Mbps', tier: 'raw', note: 'Tier 2 Raw' }
    ]
  },
  {
    id: 'f1-abu-dhabi', sport: 'f1', state: 'in', inBreak: false, isFavorite: false, favLabel: '',
    away: { abbr: 'VER', name: 'M. Verstappen (P1)', score: 1, record: '1:22.4', rank: 1, isFav: false },
    home: { abbr: 'NOR', name: 'L. Norris (P2 +0.08s)', score: 2, record: '1:22.5', rank: 2, isFav: false },
    clock: 'Q3 · 04:18', gameProgress: 78, htReturnMin: 0,
    note: 'Abu Dhabi GP Qualifying · Yas Marina',
    stakes: 'Season Finale', tier: 'good', redditComments: 2950,
    breakdown: { base: 30, fav: 0, conf: 0, stakes: 30, quality: 25, crunch: 22, blowout: 0, buzz: 9, pregame: 0 },
    streams: [
      { id: 'ch-skyf1', name: 'Sky Sports F1 4K', quality: '4K50', bitrate: '15.0 Mbps', tier: 'curated', note: 'Default F1 Channel' },
      { id: 'ch-espn2', name: 'ESPN2', quality: '1080p60', bitrate: '8.1 Mbps', tier: 'curated', note: 'US Linear Feed' }
    ]
  },
  {
    id: 'mlb-nyy-bos', sport: 'mlb', state: 'in', inBreak: false, isFavorite: false, favLabel: '',
    away: { abbr: 'NYY', name: 'New York Yankees', score: 4, record: 'Winter', rank: null, isFav: false },
    home: { abbr: 'BOS', name: 'Boston Red Sox', score: 4, record: 'Winter', rank: null, isFav: false },
    clock: 'BOT 8 · 2 OUT', gameProgress: 87, htReturnMin: 0,
    note: 'MLB Network Showcase · Tied Late',
    stakes: 'Rivalry', tier: 'good', redditComments: 320,
    breakdown: { base: 40, fav: 0, conf: 0, stakes: 30, quality: 25, crunch: 24, blowout: 0, buzz: 5, pregame: 0 },
    streams: [
      { id: 'ch-mlbn2', name: 'MLB Network', quality: '1080p60', bitrate: '8.0 Mbps', tier: 'curated', note: 'Curated Linear' }
    ]
  },
  {
    id: 'nhl-edm-vgk', sport: 'nhl', state: 'in', inBreak: false, isFavorite: false, favLabel: '',
    away: { abbr: 'EDM', name: 'Edmonton Oilers', score: 2, record: '17-9-2', rank: null, isFav: false },
    home: { abbr: 'VGK', name: 'Vegas Golden Knights', score: 1, record: '18-7-3', rank: null, isFav: false },
    clock: '2ND · 11:04', gameProgress: 48, htReturnMin: 16,
    note: 'Pacific Division Showdown',
    stakes: 'Regular Season', tier: 'good', redditComments: 720,
    breakdown: { base: 50, fav: 0, conf: 0, stakes: 0, quality: 25, crunch: 14, blowout: 0, buzz: 7, pregame: 0 },
    streams: [
      { id: 'ch-espn2h', name: 'ESPN2', quality: '1080p60', bitrate: '8.1 Mbps', tier: 'curated', note: 'Curated Linear' }
    ]
  },
  {
    id: 'nba-nyk-mil', sport: 'nba', state: 'in', inBreak: false, isFavorite: false, favLabel: '',
    away: { abbr: 'NYK', name: 'New York Knicks', score: 71, record: '15-9', rank: null, isFav: false },
    home: { abbr: 'MIL', name: 'Milwaukee Bucks', score: 96, record: '14-10', rank: null, isFav: false },
    clock: 'Q3 · 4:20', gameProgress: 66, htReturnMin: 13,
    note: 'Blowout Penalty Applied (-30 pts)',
    stakes: 'Regular Season', tier: 'good', redditComments: 610,
    breakdown: { base: 80, fav: 0, conf: 0, stakes: 0, quality: 25, crunch: 0, blowout: -30, buzz: 6, pregame: 0 },
    streams: [
      { id: 'ch-nbatv', name: 'NBA TV', quality: '1080p60', bitrate: '7.9 Mbps', tier: 'curated', note: 'Curated Linear' }
    ]
  },
  {
    id: 'cfb-pur-iu', sport: 'cfb', state: 'upcoming', inBreak: false, isFavorite: true, favLabel: 'Purdue Football',
    away: { abbr: 'PUR', name: 'Purdue Boilermakers', score: 0, record: '6-6', rank: null, isFav: true },
    home: { abbr: 'IU',  name: 'Indiana Hoosiers', score: 0, record: '10-2', rank: 9, isFav: false },
    clock: 'TOMORROW · 1:30 PM', gameProgress: 0, htReturnMin: 18,
    note: 'Old Oaken Bucket · Auto-tunes 15m pregame',
    stakes: 'Rivalry', tier: 'good', redditComments: 0,
    breakdown: { base: 70, fav: 175, conf: 8, stakes: 30, quality: 25, crunch: 0, blowout: 0, buzz: 5, pregame: 0 },
    streams: [
      { id: 'ch-btn2', name: 'Big Ten Network', quality: '1080p60', bitrate: '8.3 Mbps', tier: 'curated', note: 'Scheduled Linear' }
    ]
  },
  {
    id: 'mlb-col-lad', sport: 'mlb', state: 'upcoming', inBreak: false, isFavorite: true, favLabel: 'Colorado Rockies',
    away: { abbr: 'COL', name: 'Colorado Rockies', score: 0, record: 'Spring', rank: null, isFav: true },
    home: { abbr: 'LAD', name: 'Los Angeles Dodgers', score: 0, record: 'Spring', rank: null, isFav: false },
    clock: 'UPCOMING · 6:40 PM', gameProgress: 0, htReturnMin: 0,
    note: 'Rockies.TV Showcase · Auto-tunes 10m pregame',
    stakes: 'Regular Season', tier: 'good', redditComments: 0,
    breakdown: { base: 40, fav: 120, conf: 0, stakes: 0, quality: 25, crunch: 0, blowout: 0, buzz: 1, pregame: 0 },
    streams: [
      { id: 'ch-colr', name: 'Colorado Rockies (Rockies.TV)', quality: '1080p60', bitrate: '8.4 Mbps', tier: 'curated', note: 'Preferred Rockies Feed' },
      { id: 'ch-mlbn', name: 'MLB Network', quality: '1080p60', bitrate: '8.0 Mbps', tier: 'curated', note: 'Secondary Linear' }
    ]
  }
];

export const MOCK_FILTERED_GAMES = [
  { id: 'filt-1', sport: 'nba', matchup: 'DET 64 @ CHA 92 (Q3 · 2:11)', reason: 'Blowout (-30) & low priority; curated channel probe down' },
  { id: 'filt-2', sport: 'nhl', matchup: 'SJS 1 @ ANA 2 (2ND · 8:40)', reason: 'Regional blackout — no healthy curated or raw PPV match' }
];

export const INITIAL_FEED_HISTORY = [
  {
    id: 'hist-1', gameId: 'nba-lal-den', sport: 'nba',
    matchup: 'LAL 58 @ DEN 61', channel: 'Altitude Sports',
    agoText: '18 min ago', streamedMin: 31,
    tag: 'Halftime Jump', tagType: 'warning',
    reason: 'Nuggets hit halftime → jumped to DEN @ KC (13m return timer)'
  },
  {
    id: 'hist-2', gameId: 'cbb-pur-msu', sport: 'cbb',
    matchup: '#4 PUR 44 @ #11 MSU 41', channel: 'Big Ten Network',
    agoText: '49 min ago', streamedMin: 32,
    tag: 'Priority Overtake', tagType: 'primary',
    reason: 'Nuggets tipped off (+250 Fav > +200 Purdue CBB)'
  },
  {
    id: 'hist-3', gameId: 'nhl-col-dal', sport: 'nhl',
    matchup: 'COL 2 @ DAL 1', channel: 'Altitude Sports 2',
    agoText: '1h 21m ago', streamedMin: 24,
    tag: 'Intermission Jump', tagType: 'warning',
    reason: 'Avalanche 1st intermission → jumped to #4 Purdue @ #11 MSU'
  },
  {
    id: 'hist-4', gameId: 'f1-abu-dhabi', sport: 'f1',
    matchup: 'F1 Abu Dhabi Qualifying (Q2)', channel: 'Sky Sports F1 4K',
    agoText: '1h 45m ago', streamedMin: 37,
    tag: 'Pregame Opened', tagType: 'success',
    reason: 'Avalanche entered 10m pregame window (+250 Fav)'
  },
  {
    id: 'hist-5', gameId: 'nba-bos-okc', sport: 'nba',
    matchup: 'BOS 62 @ OKC 59', channel: 'TNT',
    agoText: '2h 22m ago', streamedMin: 35,
    tag: 'Auto-Director', tagType: 'neutral',
    reason: 'Top neutral NBA Cup marquee before evening favorites tipped off'
  }
];
