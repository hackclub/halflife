/**
 * The one sanitizer policy for user Markdown rendered as HTML.
 *
 * The server renderer and the review editor's live preview both sanitize through this, so what the reviewer sees while writing is what the maker gets: form controls, buttons, inputs and style elements never survive either side, and hardening the policy here hardens both. (The vendored Fabricate Markdown viewer keeps its own stricter policy; the platform's React-element renderer needs none.)
 */
export const MARKDOWN_SANITIZE_OPTIONS: { FORBID_TAGS: string[]; USE_PROFILES: { html: boolean } } = {
	FORBID_TAGS: ["style", "form", "input", "button"],
	USE_PROFILES: { html: true },
}
