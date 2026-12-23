/**
 * The one sanitizer policy for user Markdown rendered as HTML.
 *
 * `style` and `background` are refused as attributes too: an inline style can lay an invisible link over the whole review page, and either one can load an address that skips the renderer's own URL guard.
 *
 * The server renderer and the review editor's live preview both sanitize through this, so what the reviewer sees while writing is what the maker gets: form controls, buttons, inputs and style elements never survive either side, and hardening the policy here hardens both. (The vendored Fabricate Markdown viewer keeps its own stricter policy; the platform's React-element renderer needs none.)
 */
export const MARKDOWN_SANITIZE_OPTIONS: {
	FORBID_ATTR: string[]
	FORBID_TAGS: string[]
	USE_PROFILES: { html: boolean }
} = {
	FORBID_ATTR: ["style", "background"],
	FORBID_TAGS: ["style", "form", "input", "button"],
	USE_PROFILES: { html: true },
}
