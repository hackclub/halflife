/** Fabricate's T2 tabs: the record being sent, and the project itself to check it against without leaving the page. */
export const TABS = Object.freeze([
	["record", "Unified record"],
	["submission", "Submission"],
	["files", "Files"],
	["journal", "Journal & hours"],
] as const)

export type Tab = (typeof TABS)[number][0]

export interface Layout {
	key: string
	rows?: number
	/** Which titled part of the form the field sits in; the justification has none and goes at the bottom. */
	section?: "maker" | "project"
	span?: number
}

/** The columns the unified database requires, laid out for checking. */
export const REQUIRED: readonly Layout[] = Object.freeze([
	{ key: "firstName", section: "maker" },
	{ key: "lastName", section: "maker" },
	{ key: "email", section: "maker", span: 2 },
	{ key: "addressLine1", section: "maker", span: 2 },
	{ key: "addressLine2", section: "maker", span: 2 },
	{ key: "city", section: "maker" },
	{ key: "state", section: "maker" },
	{ key: "zip", section: "maker" },
	{ key: "country", section: "maker" },
	{ key: "codeUrl", section: "project", span: 2 },
	{ key: "playableUrl", section: "project", span: 2 },
	{ key: "overrideHoursSpent", section: "project" },
	{ key: "description", rows: 2, section: "project", span: 3 },
	{ key: "overrideHoursSpentJustification", rows: 4, span: 4 },
])

/** Sent to Unified as generated, but not shown: the birthday only matters as the age flag above the form. */
export const HIDDEN = new Set(["birthday"])

export const JUSTIFICATION_KEY = "overrideHoursSpentJustification"

/** The justification's height when expanded; collapsed, it takes its layout's `rows`. */
export const EXPANDED_ROWS = 24
