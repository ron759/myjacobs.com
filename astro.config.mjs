// @ts-check
import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';
import { defineConfig, fontProviders } from 'astro/config';
import vercel from '@astrojs/vercel';
import react from '@astrojs/react';
import keystatic from '@keystatic/astro';

export default defineConfig({
	site: 'https://myjacobs.com',
	output: 'server',
	adapter: vercel(),
	integrations: [mdx(), sitemap(), react(), keystatic()],
	// Friendly shortcut to the blog editor (Keystatic lives at /keystatic).
	// Keystatic's editor loads react-dom/client in dev; pre-bundle it so the
	// /keystatic page hydrates (otherwise it renders blank under `astro dev`).
	vite: {
		optimizeDeps: {
			include: ['react', 'react-dom', 'react-dom/client'],
		},
	},
	redirects: {
		'/admin': '/keystatic',
	},
	fonts: [
		{
			provider: fontProviders.local(),
			name: 'Atkinson',
			cssVariable: '--font-atkinson',
			fallbacks: ['sans-serif'],
			options: {
				variants: [
					{
						src: ['./src/assets/fonts/atkinson-regular.woff'],
						weight: 400,
						style: 'normal',
						display: 'swap',
					},
					{
						src: ['./src/assets/fonts/atkinson-bold.woff'],
						weight: 700,
						style: 'normal',
						display: 'swap',
					},
				],
			},
		},
	],
});
