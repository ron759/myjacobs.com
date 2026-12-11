import { collection, config, fields } from '@keystatic/core';

// The blog editor at /keystatic (or /admin).
// - On the live site it saves straight to GitHub (main branch), which
//   triggers a Vercel deploy, so a saved post goes live in a minute or two.
// - When running `npm run dev` it just edits the files on your computer.
export default config({
	storage: import.meta.env?.DEV
		? { kind: 'local' }
		: { kind: 'github', repo: 'ron759/myjacobs.com' },
	ui: {
		brand: { name: 'myjacobs.com' },
	},
	collections: {
		// Mirrors the `blog` collection in src/content.config.ts.
		blog: collection({
			label: 'Blog posts',
			slugField: 'title',
			path: 'src/content/blog/*',
			entryLayout: 'content',
			format: { contentField: 'content' },
			columns: ['title', 'pubDate'],
			schema: {
				title: fields.slug({
					name: { label: 'Title', validation: { isRequired: true } },
					slug: {
						label: 'URL name',
						description: 'Used in the post web address. Filled in from the title automatically.',
					},
				}),
				description: fields.text({
					label: 'Description',
					description: 'One or two sentences shown in the blog list and when the post is shared.',
					multiline: true,
					validation: { isRequired: true },
				}),
				pubDate: fields.date({
					label: 'Published date',
					defaultValue: { kind: 'today' },
					validation: { isRequired: true },
				}),
				updatedDate: fields.date({
					label: 'Updated date (optional)',
					description: 'Only set this if you change a post after it is published.',
				}),
				content: fields.markdoc({
					label: 'Post',
					extension: 'md',
					options: {
						image: {
							// Photos dropped into a post are saved under public/images/blog/
							directory: 'public/images/blog',
							publicPath: '/images/blog/',
						},
					},
				}),
			},
		}),
	},
});
