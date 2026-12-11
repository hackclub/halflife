/**
 * The check harness every `verify-*.ts` script was copying by hand: a failure counter plus the PASS/FAIL line.
 *
 * Two spellings existed – equality (`check(label, actual, expected)`) and boolean (`check(label, ok, detail)`) – so the factory has both, named for what they assert. Scripts keep their own summaries and exit lines; only the counting and printing live here.
 */
export function createChecker(): {
	check(label: string, actual: unknown, expected: unknown): void
	checkTrue(label: string, ok: boolean, detail?: string): void
	failureCount(): number
} {
	let failures = 0
	return {
		check(label, actual, expected) {
			const pass = JSON.stringify(actual) === JSON.stringify(expected)
			if (!pass) failures++
			console.log(
				`${pass ? "PASS" : "FAIL"}  ${label}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`,
			)
		},
		checkTrue(label, ok, detail = "") {
			if (!ok) failures++
			console.log(`${ok ? "PASS" : "FAIL"}  ${label}${ok || !detail ? "" : `: ${detail}`}`)
		},
		failureCount: () => failures,
	}
}
