import { timingSafeEqual } from "node:crypto"

/**
 * Constant-time equality for two secrets of the same shape: bearer tokens, webhook signatures, handoff
 * hashes.
 *
 * The length check comes first only because `timingSafeEqual` throws on a mismatch – a token's length is
 * not the secret. Null or empty presented values never match, so an unset expected secret cannot be
 * agreed with by presenting nothing.
 */
export function secretsMatch(expected: string, actual: string | null | undefined): boolean {
	if (!expected || !actual) return false
	const a = Buffer.from(expected)
	const b = Buffer.from(actual)
	return a.length === b.length && timingSafeEqual(a, b)
}
