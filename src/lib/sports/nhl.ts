import type { GameInfo, PlayerInfo, PlayerStatLine } from './types';
import { isNationalBroadcast } from './util';

const NHL_API = 'https://api-web.nhle.com/v1';

// Same window the ESPN leagues use. The old month/now endpoint stopped at
// the end of the calendar month, so late in a month the upcoming list ran dry
// (e.g. on Dec 18 it had nothing past Dec 30).
const WINDOW_PAST_MS = 7 * 24 * 3600 * 1000;
const WINDOW_FUTURE_MS = 21 * 24 * 3600 * 1000;

export async function getNhlTeamGames(abbrev: string, teamName: string): Promise<GameInfo[]> {
	try {
		const res = await fetch(`${NHL_API}/club-schedule-season/${abbrev}/now`);
		if (!res.ok) {
			console.warn(`NHL schedule ${abbrev}: HTTP ${res.status}`);
			return [];
		}
		const data = await res.json();
		const games: GameInfo[] = [];
		const now = Date.now();

		for (const g of data.games ?? []) {
			const t = new Date(g.startTimeUTC).getTime();
			if (Number.isNaN(t) || t < now - WINDOW_PAST_MS || t > now + WINDOW_FUTURE_MS) continue;
			const isHome = g.homeTeam?.abbrev === abbrev;
			const self = isHome ? g.homeTeam : g.awayTeam;
			const opp = isHome ? g.awayTeam : g.homeTeam;

			let status: GameInfo['status'] = 'scheduled';
			if (g.gameState === 'LIVE' || g.gameState === 'CRIT') status = 'live';
			else if (g.gameState === 'FINAL' || g.gameState === 'OFF') status = 'final';
			else if (g.gameState === 'PPD') status = 'postponed';

			const broadcast: string | undefined = (g.tvBroadcasts ?? [])
				.map((b: any) => b?.network)
				.filter(Boolean)
				.join(', ') || undefined;

			const oppName =
				opp?.placeName?.default && opp?.commonName?.default
					? `${opp.placeName.default} ${opp.commonName.default}`
					: (opp?.abbrev ?? 'TBD');

			games.push({
				id: `nhl-${g.id}`,
				league: 'NHL',
				team: teamName,
				opponent: oppName,
				isHome,
				startTimeUTC: g.startTimeUTC,
				venue: g.venue?.default,
				broadcast,
				isNationalTV: isNationalBroadcast(broadcast),
				link: `https://www.nhl.com/gamecenter/${g.id}`,
				status,
				statusDetail: g.gameState,
				teamScore: typeof self?.score === 'number' ? self.score : undefined,
				opponentScore: typeof opp?.score === 'number' ? opp.score : undefined,
			});
		}
		return games;
	} catch (err) {
		console.warn(`NHL schedule ${abbrev} failed:`, err);
		return [];
	}
}

export async function getNhlPlayerStats(
	id: number,
	name: string,
	team: string
): Promise<PlayerInfo | null> {
	try {
		const res = await fetch(`${NHL_API}/player/${id}/landing`);
		if (!res.ok) return null;
		const data = await res.json();
		const sub = data.featuredStats?.regularSeason?.subSeason;
		const position: string | undefined = data.position;
		const isGoalie = position === 'G';

		const stats: PlayerStatLine[] = sub
			? isGoalie
				? [
						{ label: 'GP', value: String(sub.gamesPlayed ?? '—') },
						{ label: 'W', value: String(sub.wins ?? '—') },
						{
							label: 'GAA',
							value:
								typeof sub.goalsAgainstAvg === 'number'
									? sub.goalsAgainstAvg.toFixed(2)
									: String(sub.goalsAgainstAvg ?? '—'),
						},
						{
							label: 'SV%',
							value:
								typeof sub.savePctg === 'number' ? sub.savePctg.toFixed(3) : String(sub.savePctg ?? '—'),
						},
					]
				: [
						{ label: 'G', value: String(sub.goals ?? '—') },
						{ label: 'A', value: String(sub.assists ?? '—') },
						{ label: 'P', value: String(sub.points ?? '—') },
						{ label: '+/-', value: String(sub.plusMinus ?? '—') },
					]
			: [];

		return { name, team, league: 'NHL', position, stats, updatedAt: new Date().toISOString() };
	} catch {
		return null;
	}
}
