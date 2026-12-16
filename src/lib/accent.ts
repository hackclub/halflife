/**
 * Accent colours as text and as fills, for server and client alike.
 *
 * These lived in `components/platform/ui` until a server-rendered guide page needed `onAccent` for its sign and hit the client boundary: the helpers are pure, so they live here and the UI module re-exports them for its existing importers.
 */

const ACCENT_TEXT: { [_: string]: string } = {
	"var(--color-coral)": "var(--color-coral-deep)",
	"var(--color-gold)": "var(--color-gold-ink)",
	"var(--color-orange)": "var(--color-orange-ink)",
	"var(--color-sky)": "var(--color-sky-ink)",
	"var(--color-teal)": "var(--color-teal-ink)",
	"var(--color-violet)": "var(--color-violet-deep)",
}

/**
 * An accent, as text on cream. The accents are fills first – sky as a label on cream is 2.37:1 – so a label drawn "in the week's colour" takes that colour's ink instead. Magenta and the deep tones already read, and pass through unchanged.
 */
export function accentText(accent: string): string {
	return ACCENT_TEXT[accent] ?? accent
}

/**
 * What goes on top of an accent fill: navy, except on the one fill dark enough for white. White on sky, teal, orange and violet is 1.98-3.37:1; navy on them is 4.64-7.90. The pill is the counter's ground on the same banner.
 */
export function onAccent(accent: string): { text: string; pill: string } {
	return accent === "var(--color-magenta)"
		? { pill: "rgb(0 0 0 / 0.15)", text: "#ffffff" }
		: { pill: "rgb(255 255 255 / 0.25)", text: "var(--color-navy)" }
}
