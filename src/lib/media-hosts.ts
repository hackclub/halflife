/**
 * Hosts the offline media proxy (`/api/reviews/media`) reads from, shared by the route and the reviewer's browser so the two cannot disagree on what goes through it.
 *
 * Only Hack Club's own asset hosts: Half Life's bucket, whose objects are public but are not served with CORS headers, so a browser cannot keep a copy of them itself; and Lapse's delivery hosts, whose CORS only names the production origin. A fixed list rather than whatever a journal links to, so the proxy can never be pointed at an internal address.
 */
const PROXY_HOSTS: readonly RegExp[] = Object.freeze([
	/^([a-z0-9-]+\.)*hackclub-assets\.com$/,
	/^([a-z0-9-]+\.)*lapse-hackclub\.link$/,
	/^lookout\.hackclub\.com$/,
])

export function isProxiedMediaUrl(raw: string): boolean {
	let url: URL
	try {
		url = new URL(raw)
	} catch {
		return false
	}
	if (url.protocol !== "https:" || url.username || url.password || url.port) return false
	const uploadHost = process.env.NEXT_PUBLIC_UPLOAD_HOST?.trim().toLowerCase()
	return PROXY_HOSTS.some(host => host.test(url.hostname)) || (Boolean(uploadHost) && url.hostname === uploadHost)
}
