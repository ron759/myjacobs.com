// Serve local photos (files under /public) through Vercel Image
// Optimization, so phones get a resized WebP/AVIF instead of the
// multi-megabyte original. Only on Vercel builds: `astro dev` and other
// local runs keep the plain file path, since /_vercel/image only exists
// on Vercel.

export const OPTIMIZE_IMAGES = !!process.env.VERCEL;

// Must be widths from the Vercel adapter's image sizes list.
const WIDTHS = [640, 1080, 1920];

const LOCAL_PHOTO = /^\/(?!\/).*\.(jpe?g|png|webp)$/i;

export function isLocalPhoto(src) {
	return typeof src === 'string' && LOCAL_PHOTO.test(src);
}

export function optimizedUrl(src, width, quality = 75) {
	return `/_vercel/image?url=${encodeURIComponent(src)}&w=${width}&q=${quality}`;
}

/** src, srcset and sizes for a local photo shown up to `displayWidth` CSS px wide. */
export function photoAttrs(src, displayWidth = 720) {
	if (!OPTIMIZE_IMAGES || !isLocalPhoto(src)) return { src };
	return {
		src: optimizedUrl(src, 1080),
		srcset: WIDTHS.map((w) => `${optimizedUrl(src, w)} ${w}w`).join(', '),
		sizes: `(max-width: ${displayWidth}px) 100vw, ${displayWidth}px`,
	};
}

/**
 * Markdown plugin (Sätteri hast plugin) for blog posts: every local photo
 * gets resized versions, lazy loading and async decoding. Covers photos
 * added later through the blog editor too (they land in /images/blog/).
 */
export const blogImagesPlugin = {
	name: 'blog-images',
	element: {
		filter: ['img'],
		visit(node, ctx) {
			const props = node.properties ?? {};
			const original = props.src;
			if (isLocalPhoto(original)) {
				const attrs = photoAttrs(original);
				ctx.setProperty(node, 'src', attrs.src);
				if (attrs.srcset) {
					ctx.setProperty(node, 'srcSet', attrs.srcset);
					ctx.setProperty(node, 'sizes', attrs.sizes);
				}
			}
			if (!props.loading) ctx.setProperty(node, 'loading', 'lazy');
			ctx.setProperty(node, 'decoding', 'async');
		},
	},
};
