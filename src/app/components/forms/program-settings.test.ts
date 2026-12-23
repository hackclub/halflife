import { describe, expect, test } from "bun:test"
import { changedSettings, type ProgramSettingsValues } from "./program-settings"

const loaded: ProgramSettingsValues = {
	airtableSyncEnabled: true,
	autoTakedownReportThreshold: 3,
	buildSubmissionsLastDay: null,
	designSubmissionsLastDay: "2026-12-31",
	grantReissueEnabled: true,
	programTimezone: "America/New_York",
	repoSyncEnabled: true,
	reviewClaimTtlMinutes: 30,
	shopClosesAt: "2027-01-31T23:59",
	shopGraceDays: 14,
	shopOpen: true,
	submissionsCloseAt: null,
	submissionsOpen: true,
}

describe("changedSettings", () => {
	test("leaves out every setting this admin did not touch", () => {
		expect(changedSettings(loaded, { ...loaded, shopGraceDays: 7 })).toEqual({ shopGraceDays: 7 })
		expect(changedSettings(loaded, { ...loaded })).toEqual({})
	})

	test("sends a switch turned off and a date cleared", () => {
		expect(
			changedSettings(loaded, {
				...loaded,
				designSubmissionsLastDay: null,
				grantReissueEnabled: false,
				shopClosesAt: null,
			}),
		).toEqual({ designSubmissionsLastDay: null, grantReissueEnabled: false, shopClosesAt: null })
	})

	test("reads a typed close time as UTC", () => {
		expect(changedSettings(loaded, { ...loaded, submissionsCloseAt: "2027-01-10T04:30" })).toEqual({
			submissionsCloseAt: "2027-01-10T04:30:00.000Z",
		})
	})
})
