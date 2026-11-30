let failures = 0

/** A stable project id for the pure checks below. */
export const me = "cmu7848ge00004ku8jx1dqi92"
export function check(label: string, ok: boolean, detail = ""): void {
	if (!ok) failures++
	console.log(`${ok ? "PASS" : "FAIL"}  ${label}${ok || !detail ? "" : `: ${detail}`}`)
}

export const failureCount = (): number => failures
