/**
 * Unrivaled is not on ESPN. SportSync keeps a dated snapshot of the published
 * Season 3 schedule, 2026 results, rosters, and standings, then asks TheSportsDB
 * for live scores. If that free feed fails or only returns a partial slate, the
 * snapshot stays on screen.
 *
 * The official site is linked, not scraped at runtime. SportSync is not
 * affiliated with Unrivaled.
 */
import { UNRIVALED_SNAPSHOT } from './unrivaledSnapshot';

export const UNRIVALED_LEAGUE_ID = 'unrivaled';
export const UNRIVALED_SAVED_ON = UNRIVALED_SNAPSHOT.savedOn;
export const THESPORTSDB_LEAGUE_ID = '5622';
export const THESPORTSDB_BASE = 'https://www.thesportsdb.com/api/v1/json/123';

const CLUBS = UNRIVALED_SNAPSHOT.clubs;
const CLUB_BY_ID = Object.fromEntries(CLUBS.map((club) => [club.id, club]));
const CLUB_BY_NAME = Object.fromEntries(
  CLUBS.flatMap((club) => [
    [club.name.toLowerCase(), club],
    [club.shortName.toLowerCase(), club],
    [`${club.shortName} bc`.toLowerCase(), club],
  ])
);

const liveCache = { at: 0, events: null, error: '' };
const LIVE_TTL_MS = 30 * 1000;

export function unrivaledClub(id) {
  return CLUB_BY_ID[id] || null;
}

export function unrivaledTeams() {
  return CLUBS.map((club) => ({
    key: `${UNRIVALED_LEAGUE_ID}:${club.id}`,
    id: club.id,
    leagueId: UNRIVALED_LEAGUE_ID,
    name: club.name,
    abbreviation: club.abbreviation,
    logo: club.logo,
    color: club.color,
  })).sort((a, b) => a.name.localeCompare(b.name));
}

export function unrivaledMonths() {
  const months = new Map();
  for (const game of UNRIVALED_SNAPSHOT.games) {
    const [year, month] = game.date.split('-').map(Number);
    months.set(`${year}-${month}`, { year, month });
  }
  return [...months.values()].sort((a, b) => a.year - b.year || a.month - b.month);
}

function clubFromTsdbName(name) {
  return CLUB_BY_NAME[String(name || '').trim().toLowerCase()] || null;
}

function tsdbState(status, homeScore, awayScore) {
  const value = String(status || '').toUpperCase();
  if (['1H', '2H', 'HT', 'LIVE', 'IN PLAY', 'Q1', 'Q2', 'Q3', 'Q4', 'OT', 'BT'].includes(value)) return 'in';
  if (['FT', 'AOT', 'FINAL', 'MATCH FINISHED'].includes(value)) return 'post';
  if (homeScore !== '' && awayScore !== '' && value && value !== 'NS' && value !== 'NOT STARTED') return 'post';
  return 'pre';
}

function scoreText(value) {
  if (value == null || value === '') return '';
  return String(value);
}

function sameClubs(game, home, away) {
  const ids = [game.home, game.away].sort().join('|');
  const other = [home.id, away.id].sort().join('|');
  return ids === other;
}

function overlayLive(game, liveEvents) {
  if (!liveEvents?.length) return game;
  const hit = liveEvents.find((event) => {
    const liveHome = clubFromTsdbName(event.strHomeTeam);
    const liveAway = clubFromTsdbName(event.strAwayTeam);
    if (!liveHome || !liveAway) return false;
    const local = event.dateEventLocal || event.dateEvent;
    if (local !== game.date && event.dateEvent !== game.date) return false;
    return sameClubs(game, liveHome, liveAway);
  });
  if (!hit) return game;
  const liveHome = clubFromTsdbName(hit.strHomeTeam);
  const liveAway = clubFromTsdbName(hit.strAwayTeam);
  const homeScore = liveHome?.id === game.home ? scoreText(hit.intHomeScore) : scoreText(hit.intAwayScore);
  const awayScore = liveAway?.id === game.away ? scoreText(hit.intAwayScore) : scoreText(hit.intHomeScore);
  const state = tsdbState(hit.strStatus, homeScore, awayScore);
  if (state === 'pre' && homeScore === '' && awayScore === '') return game;
  return {
    ...game,
    homeScore: homeScore || game.homeScore,
    awayScore: awayScore || game.awayScore,
    state,
    status: state === 'post' ? 'Final' : state === 'in' ? 'In progress' : game.status,
    liveSource: 'TheSportsDB',
  };
}

async function fetchTsdbSeason(season) {
  const url = `${THESPORTSDB_BASE}/eventsseason.php?id=${THESPORTSDB_LEAGUE_ID}&s=${season}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`TheSportsDB request failed (${response.status})`);
  const data = await response.json();
  return Array.isArray(data?.events) ? data.events : [];
}

export async function loadUnrivaledLiveEvents({ force = false } = {}) {
  const now = Date.now();
  if (!force && liveCache.events && now - liveCache.at < LIVE_TTL_MS) return liveCache.events;
  try {
    const [season2026, season2027] = await Promise.all([
      fetchTsdbSeason(2026).catch(() => []),
      fetchTsdbSeason(2027).catch(() => []),
    ]);
    const events = [...season2026, ...season2027];
    liveCache.at = now;
    liveCache.events = events;
    liveCache.error = events.length ? '' : 'TheSportsDB returned no Unrivaled games.';
    return events;
  } catch (error) {
    liveCache.error = error.message || 'TheSportsDB request failed';
    return liveCache.events || [];
  }
}

export function resetUnrivaledCache() {
  liveCache.at = 0;
  liveCache.events = null;
  liveCache.error = '';
}

function startFromGame(game) {
  if (!game.timeEt) {
    const [year, month, day] = game.date.split('-').map(Number);
    return { start: new Date(year, month - 1, day), end: new Date(year, month - 1, day + 1), allDay: true };
  }
  const start = new Date(`${game.date}T${game.timeEt}:00-05:00`);
  return { start, end: new Date(start.getTime() + 90 * 60 * 1000), allDay: false };
}

export function presentUnrivaledGame(game, league) {
  const home = CLUB_BY_ID[game.home];
  const away = CLUB_BY_ID[game.away];
  const { start, end, allDay } = startFromGame(game);
  const fullTitle = `${away.name} at ${home.name}`;
  return {
    id: `${UNRIVALED_LEAGUE_ID}-${game.id}`,
    sourceKey: `${UNRIVALED_LEAGUE_ID}:${game.id}`,
    uid: `${UNRIVALED_LEAGUE_ID}-${game.id}@sportsync.app`,
    title: `${away.abbreviation} @ ${home.abbreviation}`,
    fullTitle,
    start,
    end,
    allDay,
    leagueId: UNRIVALED_LEAGUE_ID,
    leagueName: league.name,
    color: league.color,
    homeTeam: home.name,
    awayTeam: away.name,
    homeAbbr: home.abbreviation,
    awayAbbr: away.abbreviation,
    homeKey: `${UNRIVALED_LEAGUE_ID}:${home.id}`,
    awayKey: `${UNRIVALED_LEAGUE_ID}:${away.id}`,
    homeLogo: home.logo,
    awayLogo: away.logo,
    homeColor: home.color,
    awayColor: away.color,
    venue: game.venue,
    broadcasts: game.broadcast ? [game.broadcast] : [],
    status: game.status,
    state: game.state,
    homeScore: game.homeScore || '',
    awayScore: game.awayScore || '',
    headline: game.note || '',
    seasonLabel: game.season === 2027 ? 'Season 3' : `${game.season} season`,
    url: `https://www.unrivaled.basketball/schedule?season=${game.season}`,
    snapshot: true,
    snapshotDate: UNRIVALED_SAVED_ON,
    liveSource: game.liveSource || '',
    homeRoster: home.roster,
    awayRoster: away.roster,
    homeCoach: home.coach,
    awayCoach: away.coach,
  };
}

export async function fetchUnrivaledMonth(league, year, month, { force = false } = {}) {
  const live = await loadUnrivaledLiveEvents({ force });
  return UNRIVALED_SNAPSHOT.games
    .filter((game) => {
      const [gameYear, gameMonth] = game.date.split('-').map(Number);
      return gameYear === year && gameMonth === month;
    })
    .map((game) => presentUnrivaledGame(overlayLive(game, live), league));
}

export function unrivaledLeagueNotes() {
  return UNRIVALED_SNAPSHOT;
}
