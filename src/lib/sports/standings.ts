import type { League, StandingsRow, StandingsTable } from './types';

const MLB_API = 'https://statsapi.mlb.com/api/v1';
const NHL_API = 'https://api-web.nhle.com/v1';
const ESPN_STANDINGS = 'https://site.api.espn.com/apis/v2/sports';

// ---------- MLB ----------

async function fetchMlbStandings(season: number): Promise<any[]> {
	const url = `${MLB_API}/standings?leagueId=103,104&season=${season}&standingsTypes=regularSeason&hydrate=division,team`;
	const res = await fetch(url);
	if (!res.ok) return [];
	const data = await res.json();
	return data.records ?? [];
}

// One table per division that contains a followed team. During the
// offseason (before Opening Day) the current year has no games yet, so fall
// back to last year's final standings.
export async function getMlbStandings(
	teams: { id: number; name: string }[]
): Promise<StandingsTable[]> {
	try {
		let season = new Date().getFullYear();
		let records = await fetchMlbStandings(season);
		const played = records.some((r) =>
			(r.teamRecords ?? []).some((t: any) => (t.wins ?? 0) + (t.losses ?? 0) > 0)
		);
		if (!played) {
			season -= 1;
			records = await fetchMlbStandings(season);
		}

		const ids = new Set(teams.map((t) => t.id));
		return records
			.filter((r) => (r.teamRecords ?? []).some((t: any) => ids.has(t.team?.id)))
			.map((r) => {
				const followed = teams.filter((t) =>
					r.teamRecords.some((tr: any) => tr.team?.id === t.id)
				);
				const rows: StandingsRow[] = [...r.teamRecords]
					.sort((a: any, b: any) => Number(a.divisionRank) - Number(b.divisionRank))
					.map((t: any) => ({
						name: t.team?.teamName ?? t.team?.name ?? '',
						abbrev: t.team?.abbreviation ?? mlbAbbrev(t.team?.name ?? ''),
						values: [
							String(t.wins ?? '—'),
							String(t.losses ?? '—'),
							String(t.winningPercentage ?? '—'),
							String(t.gamesBack ?? '—'),
						],
						followed: ids.has(t.team?.id),
					}));
				return {
					id: `mlb-${r.division?.id ?? followed[0]?.id}`,
					league: 'MLB' as League,
					title: r.division?.nameShort ?? r.division?.name ?? 'MLB',
					season: `${season}`,
					teams: followed.map((t) => t.name),
					columns: ['W', 'L', 'PCT', 'GB'],
					rows,
				};
			});
	} catch {
		return [];
	}
}

function mlbAbbrev(name: string): string {
	return name.split(' ').pop()?.slice(0, 3).toUpperCase() ?? '';
}

// ---------- NHL ----------

export async function getNhlStandings(
	teams: { abbrev: string; name: string }[]
): Promise<StandingsTable[]> {
	try {
		const res = await fetch(`${NHL_API}/standings/now`);
		if (!res.ok) return [];
		const data = await res.json();
		const all: any[] = data.standings ?? [];
		const abbrevs = new Set(teams.map((t) => t.abbrev));

		const divisions = [
			...new Set(
				all.filter((s) => abbrevs.has(s.teamAbbrev?.default)).map((s) => s.divisionName)
			),
		];

		return divisions.map((div) => {
			const inDiv = all
				.filter((s) => s.divisionName === div)
				.sort((a, b) => (a.divisionSequence ?? 0) - (b.divisionSequence ?? 0));
			const seasonId = String(inDiv[0]?.seasonId ?? '');
			const season =
				seasonId.length === 8 ? `${seasonId.slice(0, 4)}-${seasonId.slice(6)}` : '';
			return {
				id: `nhl-${div}`,
				league: 'NHL' as League,
				title: `${div} Division`,
				season,
				teams: teams
					.filter((t) => inDiv.some((s) => s.teamAbbrev?.default === t.abbrev))
					.map((t) => t.name),
				columns: ['GP', 'W', 'L', 'OT', 'PTS'],
				rows: inDiv.map((s) => ({
					name: s.teamCommonName?.default ?? s.teamName?.default ?? s.teamAbbrev?.default ?? '',
					abbrev: s.teamAbbrev?.default ?? '',
					values: [s.gamesPlayed, s.wins, s.losses, s.otLosses, s.points].map((v) =>
						String(v ?? '—')
					),
					followed: abbrevs.has(s.teamAbbrev?.default),
				})),
			};
		});
	} catch {
		return [];
	}
}

// ---------- ESPN (NFL, college football, college basketball) ----------

function espnStat(entry: any, type: string): any {
	return (entry.stats ?? []).find((s: any) => s.type === type);
}

function espnNum(entry: any, type: string): number {
	const v = Number(espnStat(entry, type)?.value);
	return Number.isNaN(v) ? 0 : v;
}

function espnDisplay(entry: any, type: string): string {
	return espnStat(entry, type)?.displayValue ?? '—';
}

// NFL: the division that contains each followed team.
export async function getNflStandings(
	teams: { id: string; name: string }[]
): Promise<StandingsTable[]> {
	try {
		const res = await fetch(`${ESPN_STANDINGS}/football/nfl/standings?level=3`);
		if (!res.ok) return [];
		const data = await res.json();
		const divisions: any[] = (data.children ?? []).flatMap((c: any) => c.children ?? [c]);
		const ids = new Set(teams.map((t) => t.id));
		const year = data.season?.year ?? new Date().getFullYear();

		return divisions
			.filter((d) => (d.standings?.entries ?? []).some((e: any) => ids.has(String(e.team?.id))))
			.map((d) => {
				const entries = [...d.standings.entries].sort(
					(a: any, b: any) =>
						espnNum(b, 'winpercent') - espnNum(a, 'winpercent') ||
						espnNum(a, 'playoffseed') - espnNum(b, 'playoffseed')
				);
				return {
					id: `nfl-${d.id ?? d.name}`,
					league: 'NFL' as League,
					title: d.name ?? 'NFL',
					season: `${year}`,
					teams: teams
						.filter((t) => entries.some((e: any) => String(e.team?.id) === t.id))
						.map((t) => t.name),
					columns: ['W-L', 'PCT', 'DIV', 'GB'],
					rows: entries.map((e: any) => ({
						name: e.team?.shortDisplayName ?? e.team?.displayName ?? '',
						abbrev: e.team?.abbreviation ?? '',
						values: [
							espnDisplay(e, 'total'),
							espnDisplay(e, 'winpercent'),
							espnDisplay(e, 'vsdiv'),
							espnDisplay(e, 'gamesbehind'),
						],
						followed: ids.has(String(e.team?.id)),
					})),
				};
			});
	} catch {
		return [];
	}
}

// College: one conference table. ESPN's playoffseed is the conference
// standing order, so sort by it.
export async function getCollegeConferenceStandings(
	league: 'CFB' | 'CBB',
	groupId: string,
	teams: { id: string; name: string }[]
): Promise<StandingsTable[]> {
	const path = league === 'CFB' ? 'football/college-football' : 'basketball/mens-college-basketball';
	try {
		const res = await fetch(`${ESPN_STANDINGS}/${path}/standings?group=${groupId}`);
		if (!res.ok) return [];
		const data = await res.json();
		const entries: any[] = data.standings?.entries ?? [];
		if (entries.length === 0) return [];
		const ids = new Set(teams.map((t) => t.id));
		const year: number = data.season?.year ?? new Date().getFullYear();
		const conf: string = (data.abbreviation ?? data.shortName ?? data.name ?? 'Conference').toUpperCase();
		const sport = league === 'CFB' ? 'Football' : "Men's Basketball";

		const sorted = [...entries].sort(
			(a, b) => (espnNum(a, 'playoffseed') || 99) - (espnNum(b, 'playoffseed') || 99)
		);

		return [
			{
				id: `${league.toLowerCase()}-${groupId}`,
				league,
				title: `${conf} ${sport}`,
				// Basketball seasons span two calendar years; ESPN labels them by
				// the year they end in (2027 = 2026-27).
				season: league === 'CBB' ? `${year - 1}-${String(year).slice(2)}` : `${year}`,
				teams: teams
					.filter((t) => entries.some((e) => String(e.team?.id) === t.id))
					.map((t) => t.name),
				columns: ['CONF', 'OVR'],
				rows: sorted.map((e) => ({
					name: e.team?.shortDisplayName ?? e.team?.displayName ?? '',
					abbrev: e.team?.abbreviation ?? '',
					values: [espnDisplay(e, 'vsconf'), espnDisplay(e, 'total')],
					followed: ids.has(String(e.team?.id)),
				})),
			},
		];
	} catch {
		return [];
	}
}
