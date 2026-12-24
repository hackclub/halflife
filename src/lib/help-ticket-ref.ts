/** A Slack message timestamp as stored: seconds, a dot, and the digits after it. */
const TIMESTAMP = /^\d+\.\d+$/

/** The message timestamp one pasted reference names: a permalink, a client thread link, or the timestamp itself. */
function helpTsOf(ref: string): string {
	// A link to a reply names the thread it belongs to, and the ticket is the thread's first message.
	const thread = /[?&]thread_ts=(\d+\.\d+)/.exec(ref)?.[1]
	if (thread) return thread
	const permalink = /\/archives\/[A-Z0-9]+\/p(\d+)(\d{6})(?!\d)/.exec(ref)
	if (permalink) return `${permalink[1]}.${permalink[2]}`
	return /\/thread\/[A-Z0-9]+-(\d+\.\d+)/.exec(ref)?.[1] ?? ref
}

/**
 * What a person typed into the ticket lookup, split on spaces and commas: the timestamps it names, without repeats, and the pieces that name none.
 */
export function parseHelpTicketRefs(text: string): { helpTs: string[]; unread: string[] } {
	const helpTs = new Set<string>()
	const unread: string[] = []
	for (const ref of text.split(/[\s,<>]+/)) {
		if (!ref) continue
		const ts = helpTsOf(ref.split("|")[0] ?? ref)
		if (TIMESTAMP.test(ts)) helpTs.add(ts)
		else unread.push(ref)
	}
	return { helpTs: [...helpTs], unread }
}
