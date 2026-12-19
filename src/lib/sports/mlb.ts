import type { GameInfo, PlayerInfo, PlayerStatLine } from './types';
import { isNationalBroadcast, toDateStr } from './util';

const MLB_API = 'https://statsapi.mlb.com/api/v1';

// broadcasts(all) mixes radio, Spanish feeds and both teams' local TV, and
// the first entry is often a radio station. Pick an English TV channel:
// national first, then our team's side, then anything on TV.
function pickMlbBroadcast(
	broadcasts: any[] | undefined,
	isHome: boolean
): { name?: string; national: boolean } {
	const tv = (broadcasts ?? []).filter(
		(b) => b?.type === 'TV' && (!b.language || b.language === 'en') && b.name
	);
	const national = tv.find((b) => b.isNational);
	if (national) return { name: national.name, national: true };
	const side = isHome ? 'home' : 'away';
	const ours = tv.find((b) => b.homeAway === side) ?? tv[0];
	return { name: ours?.name, national: false };
}

export async function getMlbTeamGames(teamId: number, teamName: string): Promise<GameInfo[]> {
	const today = new Date();
	const start = new Date(today);
	start.setDate(start.getDate() - 5);
	const end = new Date(today);
	end.setDate(end.getDate() + 14);
	const url = `${MLB_API}/schedule?sportId=1&teamId=${teamId}&startDate=${toDateStr(start)}&endDate=${toDateStr(end)}&hydrate=broadcasts(all),venue`;

	try {
		const res = await fetch(url);
		if (!res.ok) return [];
		const data = await res.json();
		const games: GameInfo[] = [];

		for (const date of data.dates ?? []) {
			for (const g of date.games ?? []) {
				const isHome = g.teams?.home?.team?.id === teamId;
				const self = isHome ? g.teams?.home : g.teams?.away;
				const opp = isHome ? g.teams?.away : g.teams?.home;
				const abstractState: string | undefined = g.status?.abstractGameState;
				const detailedState: string = g.status?.detailedState ?? '';

				let status: GameInfo['status'] = 'scheduled';
				if (abstractState === 'Live') status = 'live';
				else if (abstractState === 'Final') status = 'final';
				if (/postpon/i.test(detailedState)) status = 'postponed';

				const picked = pickMlbBroadcast(g.broadcasts, isHome);
				const broadcast = picked.name;

				games.push({
					id: `mlb-${g.gamePk}`,
					league: 'MLB',
					team: teamName,
					opponent: opp?.team?.name ?? 'TBD',
					isHome,
					startTimeUTC: g.gameDate,
					venue: g.venue?.name,
					broadcast,
					isNationalTV: picked.national || isNationalBroadcast(broadcast),
					link: `https://www.mlb.com/gameday/${g.gamePk}`,
					status,
					statusDetail: detailedState || undefined,
					teamScore: typeof self?.score === 'number' ? self.score : undefined,
					opponentScore: typeof opp?.score === 'number' ? opp.score : undefined,
				});
			}
		}
		return games;
	} catch {
		return [];
	}
}

async function fetchMlbHittingStat(id: number, season: number): Promise<any | undefined> {
	const url = `${MLB_API}/people/${id}/stats?stats=season&group=hitting&season=${season}`;
	const res = await fetch(url);
	if (!res.ok) return undefined;
	const data = await res.json();
	return data.stats?.[0]?.splits?.[0]?.stat;
}

export async function getMlbPlayerStats(
	id: number,
	name: string,
	team: string
): Promise<PlayerInfo | null> {
	try {
		// From New Year's Day until Opening Day the new season has no stats
		// yet, so fall back to last season instead of showing a blank card.
		const season = new Date().getFullYear();
		const stat =
			(await fetchMlbHittingStat(id, season)) ?? (await fetchMlbHittingStat(id, season - 1));
		const stats: PlayerStatLine[] = stat
			? [
					{ label: 'AVG', value: String(stat.avg ?? '—') },
					{ label: 'HR', value: String(stat.homeRuns ?? '—') },
					{ label: 'RBI', value: String(stat.rbi ?? '—') },
					{ label: 'OPS', value: String(stat.ops ?? '—') },
					{ label: 'SB', value: String(stat.stolenBases ?? '—') },
				]
			: [];

		return {
			name,
			team,
			league: 'MLB',
			position: undefined,
			stats,
			updatedAt: new Date().toISOString(),
		};
	} catch {
		return null;
	}
}
