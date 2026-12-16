import { sessionCookie } from "./auth"
import { seedApprovedProject, seedUser } from "./db"
import { expect, test } from "./fixtures"

/**
 * From NPS: on a phone the parts list was a 480px table scrolling sideways under a thumb, inside a page (and
 * the submit sheet) that is already one thumb-driven column. At phone width the BOM rows stack instead: each
 * part reads as a small card with labelled qty/unit/total/vendor lines, and nothing on the page scrolls
 * sideways to reach a price.
 */
test("the parts list stacks instead of scrolling sideways on a phone", async ({ browser, baseURL }) => {
	const maker = await seedUser({ onboarding: "complete", verified: true })
	const projectId = await seedApprovedProject(maker.id)

	const context = await browser.newContext({
		baseURL,
		storageState: { cookies: [sessionCookie(maker.token)], origins: [] },
		viewport: { height: 812, width: 375 },
	})
	const page = await context.newPage()
	await page.goto(`/projects/${projectId}`)

	const bomHeading = page.getByRole("heading", { name: "Bill of materials" })
	await bomHeading.scrollIntoViewIfNeeded()
	await expect(bomHeading).toBeVisible({ timeout: 15_000 })

	// The seeded part reads stacked, with its quantity and prices on their own labelled lines.
	await expect(page.locator("tbody").getByText("Part", { exact: true }).first()).toBeVisible()
	await expect(page.locator("tbody").getByText("Qty", { exact: true }).first()).toBeVisible()

	// And the table itself fits the phone: no 480px minimum width to pan across.
	const table = page.locator("table").first()
	const box = await table.boundingBox()
	expect(box?.width ?? 999).toBeLessThanOrEqual(375)

	await page.screenshot({ path: "/tmp/p01shots/p0-10-mobile-bom.png" })
	await context.close()
})
