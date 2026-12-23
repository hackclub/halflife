/** The settings the form edits. The two close times are `datetime-local` text, read as UTC. */
export interface ProgramSettingsValues {
	airtableSyncEnabled: boolean
	autoTakedownReportThreshold: number
	buildSubmissionsLastDay: string | null
	designSubmissionsLastDay: string | null
	grantReissueEnabled: boolean
	programTimezone: string
	repoSyncEnabled: boolean
	reviewClaimTtlMinutes: number
	shopClosesAt: string | null
	shopGraceDays: number
	shopOpen: boolean
	submissionsCloseAt: string | null
	submissionsOpen: boolean
}

function changedFields<T extends object>(loaded: T, form: T): Partial<T> {
	const changed: Partial<T> = {}
	// biome-ignore lint/suspicious/noForIn: it is the loop that keeps each key's type, and the form is a plain object.
	for (const key in form) if (form[key] !== loaded[key]) changed[key] = form[key]
	return changed
}

const utcInstant = (value: string | null): string | null => (value ? new Date(`${value}Z`).toISOString() : null)

/**
 * What a save sends: only the settings this admin changed since the page loaded.
 *
 * Sending the whole form would put back every switch another admin had moved in the meantime, including the one that sends real money.
 */
export function changedSettings(loaded: ProgramSettingsValues, form: ProgramSettingsValues) {
	const { shopClosesAt, submissionsCloseAt, ...rest } = changedFields(loaded, form)
	return {
		...rest,
		...(shopClosesAt === undefined ? {} : { shopClosesAt: utcInstant(shopClosesAt) }),
		...(submissionsCloseAt === undefined ? {} : { submissionsCloseAt: utcInstant(submissionsCloseAt) }),
	}
}
