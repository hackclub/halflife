import "server-only"
import { connection } from "next/server"

/**
 * The current time, read for this request.
 *
 * A server component that reads the clock has to opt into dynamic rendering first, or Next can prerender it once and serve that one moment to everyone. `connection()` is what opts in, so the call is made here rather than repeated at each page that needs the time.
 */
export async function requestTime(): Promise<Date> {
	await connection()
	return new Date()
}
