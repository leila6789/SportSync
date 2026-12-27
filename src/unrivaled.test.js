import { LEAGUES, fetchLeagueMonth, fetchLeagueTeams, fetchPublishedMonths, resetScheduleCache } from './schedule';
import { UNRIVALED_SNAPSHOT } from './unrivaledSnapshot';
import { fetchUnrivaledMonth, resetUnrivaledCache, unrivaledTeams } from './unrivaled';

const league = LEAGUES.find((item) => item.id === 'unrivaled');

beforeEach(() => {
  resetScheduleCache();
  resetUnrivaledCache();
});

test('keeps eight Season 3 clubs and the published January 8 openers', async () => {
  expect(unrivaledTeams().map((team) => team.name)).toEqual([
    'Breeze BC',
    'Hive BC',
    'Laces BC',
    'Lunar Owls BC',
    'Mist BC',
    'Phantom BC',
    'Rose BC',
    'Vinyl BC',
  ]);
  expect(UNRIVALED_SNAPSHOT.savedOn).toBe('2026-12-27');
  expect(UNRIVALED_SNAPSHOT.games.filter((game) => game.season === 2027)).toHaveLength(56);
  const months = await fetchPublishedMonths(league);
  expect(months).toEqual(expect.arrayContaining([
    { year: 2026, month: 1 },
    { year: 2027, month: 1 },
    { year: 2027, month: 3 },
  ]));
});

test('loads the snapshot when TheSportsDB is unavailable', async () => {
  global.fetch = jest.fn(async () => {
    throw new Error('offline');
  });
  const teams = await fetchLeagueTeams(league);
  expect(teams).toHaveLength(8);
  const games = await fetchLeagueMonth(league, 2027, 1);
  const opener = games.find((game) => game.fullTitle === 'Phantom BC at Mist BC');
  expect(opener).toMatchObject({
    venue: 'TD Garden, Boston, MA',
    homeTeam: 'Mist BC',
    awayTeam: 'Phantom BC',
    state: 'pre',
  });
  expect(opener.start.toISOString()).toBe('2027-01-09T00:00:00.000Z');
  expect(opener.url).toBe('https://www.unrivaled.basketball/schedule?season=2027');
  expect(games.some((game) => game.fullTitle === 'Vinyl BC at Breeze BC')).toBe(true);
});

test('links 2026 games to the 2026 schedule page', async () => {
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ events: [] }) }));
  const games = await fetchLeagueMonth(league, 2026, 3);
  const championship = games.find((game) => game.headline === 'Championship');
  expect(championship.url).toBe('https://www.unrivaled.basketball/schedule?season=2026');
  expect(championship.fullTitle).toBe('Mist BC at Phantom BC');
  expect(championship.awayScore).toBe('80');
  expect(championship.homeScore).toBe('74');
});

test('overlays a live TheSportsDB score onto the saved matchup', async () => {
  global.fetch = jest.fn(async (url) => {
    const href = String(url);
    if (href.includes('s=2027')) {
      return {
        ok: true,
        json: async () => ({
          events: [{
            strHomeTeam: 'Mist BC',
            strAwayTeam: 'Phantom BC',
            dateEvent: '2027-01-09',
            dateEventLocal: '2027-01-08',
            intHomeScore: '71',
            intAwayScore: '68',
            strStatus: 'FT',
          }],
        }),
      };
    }
    return { ok: true, json: async () => ({ events: [] }) };
  });
  const games = await fetchUnrivaledMonth(league, 2027, 1, { force: true });
  const opener = games.find((game) => game.fullTitle === 'Phantom BC at Mist BC');
  expect(opener).toMatchObject({
    homeScore: '71',
    awayScore: '68',
    state: 'post',
    status: 'Final',
    liveSource: 'TheSportsDB',
  });
});

test('keeps March 5 flex games on the calendar with the published matchups', async () => {
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ events: [] }) }));
  const games = await fetchLeagueMonth(league, 2027, 3);
  const flex = games.filter((game) => game.headline === 'Flex Schedule 305 Day');
  expect(flex).toHaveLength(4);
  expect(flex.every((game) => game.allDay)).toBe(true);
  expect(flex.map((game) => game.fullTitle).sort()).toEqual([
    'Breeze BC at Vinyl BC',
    'Hive BC at Lunar Owls BC',
    'Laces BC at Phantom BC',
    'Mist BC at Rose BC',
  ]);
});
