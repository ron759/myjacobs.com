// In-game lines for favorite players, read from each game's box score.
// Season totals (players.json) only move after a game ends, so this is what
// makes the player cards feel live while a game is on.

import {
	CBB_PLAYERS,
	MLB_PLAYERS,
	NFL_PLAYERS,
	NHL_PLAYERS,
} from '../../data/sports-config';
import type { GameInfo, LivePlayerLine, PlayerStatLine } from './types';
import { withTimeout } from './util';

const MLB_API = 'https://statsapi.mlb.com/api/v1';
const NHL_API = 'https://api-web.nhle.com/v1';
const ESPN_SITE = 'https://site.api.espn.com/apis/site/v2/sports';

const BOX_TIMEOUT_MS = 6000;

// A finished game's box score doesn't change, so keep it a while instead of
// re-reading it on every scoreboard refresh.
const FINAL_CACHE_MS = 30 * 60 * 1000;
const finalCache = new Map<string, { lines: LivePlayerLine[]; expires: number }>();

// The box score is read twice per refresh for a live NHL game (once for the
// period and clock, once for player lines), so share one fetch for a few
// seconds instead of asking twice.
const jsonCache = new Map<string, { data: Promise<any>; expires: number }>();
function getJson(url: string): Promise<any> {
	const now = Date.now();
	const hit = jsonCache.get(url);
	if (hit && hit.expires > now) return hit.data;
	const data = fetch(url).then((res) => (res.ok ? res.json() : null));
	jsonCache.set(url, { data, expires: now + 5000 });
	data.catch(() => jsonCache.delete(url));
	for (const [k, v] of jsonCache) if (v.expires <= now) jsonCache.delete(k);
	return data;
}

const str = (v: unknown, fallback = '0'): string =>
	v === undefined || v === null || v === '' ? fallback : String(v);

function baseLine(g: GameInfo, name: string, stats: PlayerStatLine[]): LivePlayerLine {
	return {
		name,
		team: g.team,
		league: g.league,
		gameId: g.id,
		gameStatus: g.status === 'live' ? 'live' : 'final',
		opponent: g.opponent,
		stats,
	};
}

async function mlbLines(g: GameInfo): Promise<LivePlayerLine[]> {
	const players = MLB_PLAYERS.filter((p) => p.team === g.team);
	if (players.length === 0) return [];
	const pk = g.id.replace(/^mlb-/, '');
	const res = await fetch(`${MLB_API}/game/${pk}/boxscore`);
	if (!res.ok) return [];
	const data = await res.json();
	const side = g.isHome ? data.teams?.home : data.teams?.away;
	const lines: LivePlayerLine[] = [];
	for (const p of players) {
		const b = side?.players?.[`ID${p.id}`]?.stats?.batting;
		if (!b || Object.keys(b).length === 0) continue; // not in the lineup
		const stats: PlayerStatLine[] = [
			{ label: 'H-AB', value: `${str(b.hits)}-${str(b.atBats)}` },
			{ label: 'R', value: str(b.runs) },
			{ label: 'HR', value: str(b.homeRuns) },
			{ label: 'RBI', value: str(b.rbi) },
			{ label: 'BB', value: str(b.baseOnBalls) },
		];
		if (Number(b.stolenBases) > 0) stats.push({ label: 'SB', value: str(b.stolenBases) });
		lines.push(baseLine(g, p.name, stats));
	}
	return lines;
}

async function nhlLines(g: GameInfo): Promise<LivePlayerLine[]> {
	const players = NHL_PLAYERS.filter((p) => p.team === g.team);
	if (players.length === 0) return [];
	const id = g.id.replace(/^nhl-/, '');
	const data = await getJson(`${NHL_API}/gamecenter/${id}/boxscore`);
	if (!data) return [];
	const side = g.isHome
		? data.playerByGameStats?.homeTeam
		: data.playerByGameStats?.awayTeam;
	if (!side) return [];
	const skaters: any[] = [...(side.forwards ?? []), ...(side.defense ?? [])];
	const goalies: any[] = side.goalies ?? [];
	const lines: LivePlayerLine[] = [];

	for (const p of players) {
		const sk = skaters.find((s) => s?.playerId === p.id);
		if (sk) {
			lines.push(
				baseLine(g, p.name, [
					{ label: 'G', value: str(sk.goals) },
					{ label: 'A', value: str(sk.assists) },
					{ label: 'SOG', value: str(sk.sog ?? sk.shots) },
					{ label: '+/-', value: str(sk.plusMinus) },
					{ label: 'TOI', value: str(sk.toi, '—') },
				])
			);
			continue;
		}
		const gl = goalies.find((s) => s?.playerId === p.id);
		// A backup goalie who never went in shows up with no ice time.
		if (gl && gl.toi && gl.toi !== '00:00') {
			const sv =
				gl.saveShotsAgainst ??
				(gl.saves !== undefined && gl.shotsAgainst !== undefined
					? `${gl.saves}/${gl.shotsAgainst}`
					: undefined);
			lines.push(
				baseLine(g, p.name, [
					{ label: 'SV', value: str(sv, '—') },
					{
						label: 'SV%',
						value:
							typeof gl.savePctg === 'number' ? gl.savePctg.toFixed(3) : str(gl.savePctg, '—'),
					},
					{ label: 'GA', value: str(gl.goalsAgainst) },
					{ label: 'TOI', value: str(gl.toi, '—') },
				])
			);
		}
	}
	return lines;
}

// ESPN box scores list each stat group with its own labels, so look stats up
// by label rather than by position.
function espnStat(group: any, athleteId: string, label: string): string | undefined {
	const labels: string[] = group?.labels ?? [];
	const idx = labels.indexOf(label);
	if (idx < 0) return undefined;
	const row = (group?.athletes ?? []).find((a: any) => String(a?.athlete?.id) === athleteId);
	return row?.stats?.[idx];
}

async function espnLines(g: GameInfo): Promise<LivePlayerLine[]> {
	const league = g.league as 'NFL' | 'CBB';
	const players = (league === 'NFL' ? NFL_PLAYERS : CBB_PLAYERS).filter((p) => p.team === g.team);
	if (players.length === 0) return [];
	const path = league === 'NFL' ? 'football/nfl' : 'basketball/mens-college-basketball';
	const eventId = g.id.replace(/^[a-z]+-/, '');
	const res = await fetch(`${ESPN_SITE}/${path}/summary?event=${eventId}`);
	if (!res.ok) return [];
	const data = await res.json();
	const teamBlocks: any[] = data.boxscore?.players ?? [];
	const lines: LivePlayerLine[] = [];

	for (const p of players) {
		const groups: any[] = teamBlocks.flatMap((t) => t?.statistics ?? []);
		const inGame = groups.some((grp) =>
			(grp?.athletes ?? []).some((a: any) => String(a?.athlete?.id) === p.id)
		);
		if (!inGame) continue;

		const stats: PlayerStatLine[] = [];
		const add = (label: string, value: string | undefined) => {
			if (value !== undefined && value !== '') stats.push({ label, value });
		};

		if (league === 'NFL') {
			const passing = groups.find((grp) => grp?.name === 'passing');
			const rushing = groups.find((grp) => grp?.name === 'rushing');
			add('C/ATT', espnStat(passing, p.id, 'C/ATT'));
			add('YDS', espnStat(passing, p.id, 'YDS'));
			add('TD', espnStat(passing, p.id, 'TD'));
			add('INT', espnStat(passing, p.id, 'INT'));
			add('RUSH', espnStat(rushing, p.id, 'YDS'));
		} else {
			const grp = groups.find((x) =>
				(x?.athletes ?? []).some((a: any) => String(a?.athlete?.id) === p.id)
			);
			add('PTS', espnStat(grp, p.id, 'PTS'));
			add('REB', espnStat(grp, p.id, 'REB'));
			add('AST', espnStat(grp, p.id, 'AST'));
			add('FG', espnStat(grp, p.id, 'FG'));
			add('3PT', espnStat(grp, p.id, '3PT'));
			add('MIN', espnStat(grp, p.id, 'MIN'));
		}
		if (stats.length > 0) lines.push(baseLine(g, p.name, stats));
	}
	return lines;
}

async function linesForGame(g: GameInfo): Promise<LivePlayerLine[]> {
	try {
		switch (g.league) {
			case 'MLB':
				return await mlbLines(g);
			case 'NHL':
				return await nhlLines(g);
			case 'NFL':
			case 'CBB':
				return await espnLines(g);
			default:
				return []; // no favorite college football players to show
		}
	} catch {
		return [];
	}
}

export async function getPlayerLines(games: GameInfo[]): Promise<LivePlayerLine[]> {
	const now = Date.now();
	const jobs = games.map(async (g) => {
		if (g.status === 'final') {
			const hit = finalCache.get(g.id);
			if (hit && hit.expires > now) return hit.lines;
		}
		const lines = await withTimeout(linesForGame(g), BOX_TIMEOUT_MS, []);
		// Only cache a final that actually came back with lines, so a box
		// score that wasn't posted yet gets another try.
		if (g.status === 'final' && lines.length > 0) {
			finalCache.set(g.id, { lines, expires: now + FINAL_CACHE_MS });
		}
		return lines;
	});
	return (await Promise.all(jobs)).flat();
}

const ordinal = (n: number): string =>
	n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`;

// The team schedules only say a game is "live". For hockey and baseball, read
// the period and clock (or inning) so the live card can show where the game
// stands. College and NFL games already come with this from ESPN.
async function nhlDetail(g: GameInfo): Promise<string | undefined> {
	const id = g.id.replace(/^nhl-/, '');
	const data = await getJson(`${NHL_API}/gamecenter/${id}/boxscore`);
	const pd = data?.periodDescriptor;
	if (!pd?.number) return undefined;
	const type: string = pd.periodType ?? 'REG';
	const label =
		type === 'SO' ? 'Shootout' : type === 'OT' ? (pd.number > 4 ? `${pd.number - 3}OT` : 'OT') : `${ordinal(pd.number)}`;
	if (type === 'SO') return label;
	if (data?.clock?.inIntermission) return `${label} Intermission`;
	const left: string | undefined = data?.clock?.timeRemaining;
	return left ? `${label} · ${left}` : label;
}

async function mlbDetail(g: GameInfo): Promise<string | undefined> {
	const pk = g.id.replace(/^mlb-/, '');
	const data = await getJson(`${MLB_API}/game/${pk}/linescore`);
	const inning: string | undefined = data?.currentInningOrdinal;
	if (!inning) return undefined;
	const state: string = data?.inningState ?? data?.inningHalf ?? '';
	const outs = typeof data?.outs === 'number' && /top|bottom/i.test(state) ? ` · ${data.outs} out` : '';
	return `${state ? state + ' ' : ''}${inning}${outs}`;
}

export async function getLiveDetail(g: GameInfo): Promise<string | undefined> {
	if (g.status !== 'live') return undefined;
	try {
		if (g.league === 'NHL') return await withTimeout(nhlDetail(g), BOX_TIMEOUT_MS, undefined);
		if (g.league === 'MLB') return await withTimeout(mlbDetail(g), BOX_TIMEOUT_MS, undefined);
	} catch {
		// keep the schedule's own status text
	}
	return undefined;
}
