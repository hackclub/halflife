import "../src/lib/auth"
import { bodies } from "./verify-contracts/bodies"
import { checkRouteMethods } from "./verify-contracts/routes"
import { failureCount } from "./verify-contracts/shared"

/**
 * The contract between the browser and the API.
 *
 * Neither half of this is visible to the compiler. A client sends JSON over a string URL; the route parses it with a schema in another file. Get the method wrong and the browser is handed a 405; get a field name wrong and `.strict()` returns a 400. Both look identical from the UI – the click does nothing, the optimistic state reverts on the next refresh, and nothing is logged.
 *
 * That is not hypothetical. The phone handoff read a `data` envelope the API never had and threw on its first click for its entire life, and liking a reel sent POST to a route that only exports PUT. Neither failed to compile, and neither was caught by a verify script that exercised the library functions underneath.
 *
 * Two checks, both static – this needs no database:
 *
 * 1. every method a client fetches with is exported by the route it hits
 *
 * 2. every request body a client sends parses against that route's schema
 *
 * The bodies below are written out by hand rather than extracted, because the point is to state what the client is believed to send. When one drifts, this fails and names it.
 *
 * Run with `bun run verify:contracts`.
 */

// The project link is absolute only when the deployment names an origin, and this script has to name one itself: CI runs it with no environment at all, and the check below is about the rendering rather than about the deployment's config.
process.env.NEXT_PUBLIC_APP_URL ??= "https://halflife.hackclub.com"

checkRouteMethods()

try {
	await bodies()
	console.log(failureCount() === 0 ? "\nAll contract checks passed." : `\n${failureCount()} check(s) failed.`)
	process.exitCode = failureCount() === 0 ? 0 : 1
} catch (err) {
	console.error(err)
	process.exitCode = 1
}
