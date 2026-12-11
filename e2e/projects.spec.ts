import { sessionCookie } from "./auth"
import { seedApprovedProject, seedProject, seedUser } from "./db"
import { expect, test } from "./fixtures"
import { waitForHydration } from "./hydration"

/**
 * The grant-card purpose links to here, so a maker or anyone they forward it to must always land on the project –
 * the owner's own page when they are signed in as the maker, the public one for anyone else. Both cover the
 * "No such project" complaint this opened with: a submitted project must be visibly started, or neither lookup
 * serves it and a recipient of a paid card hits a dead banner.
 */
test("the maker opens their own project page from a purpose link", async ({ browser, baseURL }) => {
	const maker = await seedUser({ onboarding: "complete", verified: true })
	const projectId = await seedApprovedProject(maker.id)

	const context = await browser.newContext({
		baseURL,
		storageState: { cookies: [sessionCookie(maker.token)], origins: [] },
	})
	const page = await context.newPage()
	await page.goto(`/projects/${projectId}`)
	await expect(page.getByRole("heading", { name: "E2E payout" })).toBeVisible({ timeout: 15_000 })
	// A participant has no staff console to be sent to, so their own page offers no way there.
	await expect(page.getByRole("link", { name: "Admin panel" })).toHaveCount(0)
	await context.close()
})

test("a staff maker opens their own project in the admin directory from its page", async ({ browser, baseURL }) => {
	const maker = await seedUser({ onboarding: "complete", role: "ADMIN", verified: true })
	const projectId = await seedApprovedProject(maker.id)

	// Wide enough that the link, floated right, is clear of the deadline card pinned over the top-right corner from xl.
	const context = await browser.newContext({
		baseURL,
		storageState: { cookies: [sessionCookie(maker.token)], origins: [] },
		viewport: { height: 900, width: 1600 },
	})
	const page = await context.newPage()
	await page.goto(`/projects/${projectId}`)
	await expect(page.getByRole("heading", { name: "E2E payout" })).toBeVisible({ timeout: 15_000 })
	const link = page.getByRole("link", { name: "Admin panel" })
	await expect(link).toHaveAttribute("href", `/admin/projects?q=${projectId}&unstarted=1`)
	await waitForHydration(link)
	await link.click()
	await expect(page.getByRole("row").filter({ hasText: "E2E payout" })).toBeVisible({ timeout: 15_000 })
	await context.close()
})

test("a stranger opening the same link sees the public page, not No such project", async ({ openAs }) => {
	const maker = await seedUser({ onboarding: "complete", verified: true })
	const projectId = await seedApprovedProject(maker.id)
	const stranger = await openAs({ onboarding: "complete", role: "ADMIN" })

	await stranger.page.goto(`/projects/${projectId}`)
	await expect(stranger.page.getByRole("heading", { name: "E2E payout" })).toBeVisible({ timeout: 15_000 })
	// Staff reading someone else's project are one click from the row that manages it, filtered to this project alone.
	const link = stranger.page.getByRole("link", { name: "Admin panel" })
	await expect(link).toHaveAttribute("href", `/admin/projects?q=${projectId}&unstarted=1`)
})

test("a participant reading someone else's project is not offered the admin directory", async ({ openAs }) => {
	const maker = await seedUser({ onboarding: "complete", verified: true })
	const projectId = await seedApprovedProject(maker.id)
	const stranger = await openAs({ onboarding: "complete" })

	await stranger.page.goto(`/projects/${projectId}`)
	await expect(stranger.page.getByRole("heading", { name: "E2E payout" })).toBeVisible({ timeout: 15_000 })
	await expect(stranger.page.getByRole("link", { name: "Admin panel" })).toHaveCount(0)
})

test("an unstarted placeholder row stays hidden", async ({ openAs }) => {
	const maker = await seedUser({ onboarding: "complete", verified: true })
	const placeholderId = await seedProject(maker.id, "CAD")
	const stranger = await openAs({ onboarding: "complete", role: "ADMIN" })

	await stranger.page.goto(`/projects/${placeholderId}`)
	await expect(stranger.page.getByText("No such project")).toBeVisible({ timeout: 15_000 })
})
