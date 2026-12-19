import {
	CBB_PLAYERS,
	CBB_STANDINGS_GROUP,
	CBB_TEAMS,
	CFB_STANDINGS_GROUP,
	CFB_TEAMS,
	MLB_PLAYERS,
	MLB_TEAMS,
	NFL_PLAYERS,
	NFL_TEAMS,
	NHL_PLAYERS,
	NHL_TEAMS,
} from '../../data/sports-config';
import { getMlbPlayerStats, getMlbTeamGames } from './mlb';
import { getNhlPlayerStats, getNhlTeamGames } from './nhl';
import { getCbbPlayerStats, getEspnTeamGames, getNflPlayerStats } from './espn';
import { getLiveDetail, getPlayerLines } from './live';
import {
	getCollegeConferenceStandings,
	getMlbStandings,
	getNflStandings,
	getNhlStandings,
} from './standings';
import type {
	GameInfo,
	PlayerInfo,
	PlayersPayload,
	Scoreboard,
	StandingsPayload,
	StandingsTable,
} from './types';
import { withTimeout } from './util';

const FETCH_TIMEOUT_MS = 8000;

// Scoreboard cache lifetimes. While a game is on, keep it short so scores
// move. Otherwise a couple of minutes is fine, except right around a start
// time, so a game shows as live soon after it begins.
const LIVE_CACHE_MS = 20_000;
const IDLE_CACHE_MS = 120_000;
// Keep showing a favorite player's line for a while after the game ends.
const RECENT_LINES_WINDOW_MS = 8 * 3600 * 1000;

// Tiny in-memory cache. Serverless instances get reused between nearby
// requests, so this cuts down on hammering the upstream APIs without
// needing a database — it just won't help on a cold start.
let scoreboardCache: { data: Scoreboard; expires: number } | null = null;
let playersCache: { data: PlayersPayload; expires: number } | null = null;
let standingsCache: { data: StandingsPayload; expires: number } | null = null;

export async function getScoreboard(): Promise<Scoreboard> {
	if (scoreboardCache && scoreboardCache.expires > Date.now()) {
		return scoreboardCache.data;
	}

	const jobs: Promise<GameInfo[]>[] = [
		...MLB_TEAMS.map((t) => withTimeout(getMlbTeamGames(t.id, t.name), FETCH_TIMEOUT_MS, [])),
		...NHL_TEAMS.map((t) =>
			withTimeout(getNhlTeamGames(t.abbrev, t.name), FETCH_TIMEOUT_MS, [])
		),
		...NFL_TEAMS.map((t) =>
			withTimeout(getEspnTeamGames('NFL', t.id, t.name), FETCH_TIMEOUT_MS, [])
		),
		...CFB_TEAMS.map((t) =>
			withTimeout(getEspnTeamGames('CFB', t.id, t.name), FETCH_TIMEOUT_MS, [])
		),
		...CBB_TEAMS.map((t) =>
			withTimeout(getEspnTeamGames('CBB', t.id, t.name), FETCH_TIMEOUT_MS, [])
		),
	];

	const results = await Promise.all(jobs);
	const allGames = results.flat();

	const now = Date.now();
	const live = allGames.filter((g) => g.status === 'live');
	// Swap the bare "live" status for the period and clock (or inning).
	await Promise.all(
		live.map(async (g) => {
			const detail = await getLiveDetail(g);
			if (detail) g.statusDetail = detail;
		})
	);
	const upcoming = allGames
		.filter((g) => g.status === 'scheduled' && new Date(g.startTimeUTC).getTime() >= now)
		.sort((a, b) => new Date(a.startTimeUTC).getTime() - new Date(b.startTimeUTC).getTime());
	const recent = allGames
		.filter((g) => g.status === 'final')
		.sort((a, b) => new Date(b.startTimeUTC).getTime() - new Date(a.startTimeUTC).getTime())
		.slice(0, 8);

	// The same game can appear once per followed team (e.g. Braves vs Cubs),
	// which is fine: each copy carries its own team's favorite players.
	const linesFor = allGames.filter(
		(g) =>
			g.status === 'live' ||
			(g.status === 'final' && now - new Date(g.startTimeUTC).getTime() < RECENT_LINES_WINDOW_MS)
	);
	const playerLines = linesFor.length > 0 ? await getPlayerLines(linesFor) : [];

	// A game whose start time has passed but isn't marked live yet is about
	// to flip, so check again soon.
	const startingNow = allGames.some((g) => {
		const t = new Date(g.startTimeUTC).getTime();
		return g.status === 'scheduled' && t < now && now - t < 30 * 60 * 1000;
	});

	const scoreboard: Scoreboard = {
		live,
		upcoming,
		recent,
		hasLive: live.length > 0,
		playerLines,
		startingNow,
		generatedAt: new Date().toISOString(),
	};

	let ttl = scoreboard.hasLive || startingNow ? LIVE_CACHE_MS : IDLE_CACHE_MS;
	const nextStart = upcoming[0] ? new Date(upcoming[0].startTimeUTC).getTime() : NaN;
	if (!Number.isNaN(nextStart)) {
		ttl = Math.min(ttl, Math.max(LIVE_CACHE_MS, nextStart - Date.now()));
	}

	scoreboardCache = { data: scoreboard, expires: Date.now() + ttl };

	return scoreboard;
}

export async function getPlayers(): Promise<PlayersPayload> {
	if (playersCache && playersCache.expires > Date.now()) {
		return playersCache.data;
	}

	const jobs: Promise<PlayerInfo | null>[] = [
		...MLB_PLAYERS.map((p) =>
			withTimeout(getMlbPlayerStats(p.id, p.name, p.team), FETCH_TIMEOUT_MS, null)
		),
		...NHL_PLAYERS.map((p) =>
			withTimeout(getNhlPlayerStats(p.id, p.name, p.team), FETCH_TIMEOUT_MS, null)
		),
		...NFL_PLAYERS.map((p) =>
			withTimeout(getNflPlayerStats(p.id, p.name, p.team), FETCH_TIMEOUT_MS, null)
		),
		...CBB_PLAYERS.map((p) =>
			withTimeout(getCbbPlayerStats(p.id, p.name, p.team), FETCH_TIMEOUT_MS, null)
		),
	];

	const results = await Promise.all(jobs);
	const players = results.filter((p): p is PlayerInfo => p !== null);

	const payload: PlayersPayload = { players, generatedAt: new Date().toISOString() };
	playersCache = { data: payload, expires: Date.now() + 10 * 60 * 1000 };

	return payload;
}

export async function getStandings(): Promise<StandingsPayload> {
	if (standingsCache && standingsCache.expires > Date.now()) {
		return standingsCache.data;
	}

	// Order here is the order tables appear on the page.
	const jobs: Promise<StandingsTable[]>[] = [
		withTimeout(getMlbStandings(MLB_TEAMS), FETCH_TIMEOUT_MS, []),
		withTimeout(getNhlStandings(NHL_TEAMS), FETCH_TIMEOUT_MS, []),
		withTimeout(getNflStandings(NFL_TEAMS), FETCH_TIMEOUT_MS, []),
		withTimeout(
			getCollegeConferenceStandings('CFB', CFB_STANDINGS_GROUP, CFB_TEAMS),
			FETCH_TIMEOUT_MS,
			[]
		),
		withTimeout(
			getCollegeConferenceStandings('CBB', CBB_STANDINGS_GROUP, CBB_TEAMS),
			FETCH_TIMEOUT_MS,
			[]
		),
	];

	const tables = (await Promise.all(jobs)).flat();
	const payload: StandingsPayload = { tables, generatedAt: new Date().toISOString() };
	// Standings only move once a game ends; 30 minutes is plenty fresh.
	// Don't cache an empty result so a transient upstream failure retries.
	if (tables.length > 0) {
		standingsCache = { data: payload, expires: Date.now() + 30 * 60 * 1000 };
	}
	return payload;
}
