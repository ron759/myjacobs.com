import type { APIRoute } from 'astro';
import { getScoreboard } from '../../../lib/sports/aggregate';

export const GET: APIRoute = async () => {
	const data = await getScoreboard();
	return new Response(JSON.stringify(data), {
		status: 200,
		headers: {
			'Content-Type': 'application/json',
			// Browsers always ask fresh; Vercel's edge may hand the same answer
			// to everyone for a few seconds so several open tabs or devices
			// don't each hit the sports APIs.
			'Cache-Control': 'no-store',
			'Vercel-CDN-Cache-Control': 's-maxage=10, stale-while-revalidate=20',
		},
	});
};
