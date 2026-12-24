import { readFile } from "node:fs/promises"
import {
	readAudit,
	readGrantExports,
	readProgramSettings,
	seedApprovedProject,
	seedInterruptedTopUp,
	seedProjectGrantCard,
	seedSubmission,
	seedUser,
} from "./db"
import { e2eBaseUrl } from "./env"
import { expect, test } from "./fixtures"
import { waitForHydration } from "./hydration"

test("an admin can change program settings and see the audit entry", async ({ openAs }) => {
	const { page, user } = await openAs({ role: "ADMIN" })
	await page.goto("/admin/program")

	await expect(page.getByRole("heading", { level: 1, name: "Program settings" })).toBeVisible()

	const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Save settings" }) })
	await waitForHydration(form)

	const submissions = form.getByLabel("Submissions open")
	const next = !(await submissions.isChecked())
	if (next) await submissions.check()
	else await submissions.uncheck()

	await form.getByRole("button", { name: "Save settings" }).click()
	await expect(page.getByText("Saved.", { exact: true })).toBeVisible({ timeout: 15_000 })

	const settings = await readProgramSettings()
	expect(settings?.submissionsOpen).toBe(next)

	const audit = await readAudit("ADMIN_UPDATE_PROGRAM_SETTINGS")
	expect(audit?.actorEmail).toBe(user.email)

	await page.goto("/admin/audit?action=ADMIN_UPDATE_PROGRAM_SETTINGS")
	await expect(page.getByRole("heading", { level: 1, name: "Audit log" })).toBeVisible()

	const row = page.getByRole("row").filter({ hasText: "ADMIN_UPDATE_PROGRAM_SETTINGS" }).first()
	await expect(row).toBeVisible()
	await expect(row).toContainText(user.email)
})

test("an admin can generate and re-download an HCB grant CSV", async ({ openAs }) => {
	const { page } = await openAs({ onboarding: "complete", role: "ADMIN" })
	const maker = await seedUser({ onboarding: "complete" })
	const projectId = await seedApprovedProject(maker.id)

	await page.goto("/admin/grants")
	// The count is not pinned to one: a retried run leaves its own project behind with the rest.
	const generate = page.getByRole("button", { name: /Generate CSV for \d+ card grants/ })
	await expect(generate).toBeEnabled()
	await generate.click()

	const [download] = await Promise.all([
		page.waitForEvent("download"),
		page.getByRole("button", { name: /^Generate \d+ grants$/ }).click(),
	])
	expect(download.suggestedFilename()).toMatch(/^hcb-card-grants-.+\.csv$/)
	const firstBody = await readFile(await download.path(), "utf8")
	expect(firstBody).toContain(maker.email)
	expect(firstBody).toContain(
		`Half Life parts – E2E payout,Parts for E2E payout – http://localhost:3100/projects/${projectId}`,
	)

	// The file was frozen at generation: our row is in the database and the project is out of the next preview.
	const recorded = await readGrantExports()
	const mine = recorded.find(row => row.themeProjectId === projectId)
	expect(mine).toMatchObject({ amountCents: 200, email: maker.email, themeProjectId: projectId })
	expect(mine?.batchId).toBe(download.suggestedFilename().replace("hcb-card-grants-", "").replace(".csv", ""))
	await page.goto("/admin/grants?tab=excluded")
	// The table's cell, not the reason filter's option, which carries the same words.
	await expect(page.getByRole("cell", { name: "Already in an HCB CSV import" }).first()).toBeVisible()

	// The history entry re-downloads the exact file, and lives on the Batches tab.
	await page.goto("/admin/grants?tab=batches")
	const exportRow = page
		.getByRole("row")
		.filter({ hasText: download.suggestedFilename().replace("hcb-card-grants-", "").replace(".csv", "") })
		.first()
	const [again] = await Promise.all([
		page.waitForEvent("download"),
		exportRow.getByRole("link", { name: "Download CSV" }).click(),
	])
	expect(await readFile(await again.path(), "utf8")).toBe(firstBody)
})

test("a reviewer can open a project's hand-in on the review platform from the admin lists", async ({ reviewer }) => {
	const { projectTitle, submissionId, user } = await seedSubmission()

	await reviewer.goto(`/admin/projects?q=${encodeURIComponent(projectTitle)}&unstarted=1`)
	const projectRow = reviewer.getByRole("row").filter({ hasText: projectTitle })
	const projectLink = projectRow.getByRole("link", { name: "Review platform" })
	await expect(projectLink).toHaveAttribute("href", `/reviews/${submissionId}`)
	await waitForHydration(projectLink)
	await projectLink.click()
	await expect(reviewer).toHaveURL(`${e2eBaseUrl}/reviews/${submissionId}`)

	await reviewer.goto(`/admin/users/${user.id}?tab=projects`)
	await expect(reviewer.getByRole("link", { name: "Review platform" })).toHaveAttribute(
		"href",
		`/reviews/${submissionId}`,
	)
})

test("the grants Maker tab finds a maker's cards from their email, project or HCB grant", async ({ openAs }) => {
	const { page } = await openAs({ onboarding: "complete", role: "ADMIN" })
	const maker = await seedUser({ onboarding: "complete" })
	const projectId = await seedApprovedProject(maker.id)
	const hcbId = "e2egrantcard1"
	// HCB answers with the prefix, and that is what is stored.
	await seedProjectGrantCard(maker.id, maker.email, projectId, `cdg_${hcbId}`)

	const cardRow = page.getByRole("row").filter({ hasText: hcbId })
	const grantLink = cardRow.getByRole("link", { name: `cdg_${hcbId}` })

	// By email, through the finder itself.
	await page.goto("/admin/grants?tab=maker")
	await page.getByLabel("Find a maker's grant cards").fill(maker.email)
	await page.getByRole("button", { name: "Find" }).click()
	await expect(page.getByText("Grant cards for E2E Participant")).toBeVisible()
	await expect(grantLink).toHaveAttribute("href", `https://hcb.hackclub.com/grants/${hcbId}`)
	await expect(page.getByRole("link", { name: "E2E payout" })).toBeVisible()

	// By project id in the URL, and by HCB grant id: the same card either way.
	await page.goto(`/admin/grants?tab=maker&maker=${projectId}`)
	await expect(grantLink).toBeVisible()
	await page.goto(`/admin/grants?tab=maker&maker=${hcbId}`)
	await expect(grantLink).toBeVisible()

	await page.goto("/admin/grants?tab=maker&maker=nobody%40example.test")
	await expect(page.getByText(/No maker matches/)).toBeVisible()
})

test("an admin settles an interrupted top-up from the Maker tab", async ({ openAs }) => {
	const { page } = await openAs({ onboarding: "complete", role: "ADMIN" })
	const maker = await seedUser({ onboarding: "complete" })
	const projectId = await seedApprovedProject(maker.id)
	const cardId = await seedProjectGrantCard(maker.id, maker.email, projectId, `cdg_${projectId.slice(0, 8)}`)
	await seedInterruptedTopUp(maker.id, projectId, cardId)

	await page.goto(`/admin/grants?tab=maker&maker=${projectId}`)
	const note = page.getByText("A $20.00 top-up has no recorded outcome")
	await expect(note).toContainText("it held $25.00 before, and $45.00 if this landed")
	const button = page.getByRole("button", { name: "It didn't land" })
	await waitForHydration(button)
	await button.click()
	await page.getByRole("dialog").getByRole("button", { name: "It didn't land" }).click()
	await expect(note).toHaveCount(0)
})

test("a fulfiller is not offered the review platform link", async ({ openAs }) => {
	const { page } = await openAs({ onboarding: "complete", role: "FULFILLER" })
	const { projectTitle } = await seedSubmission()

	await page.goto(`/admin/projects?q=${encodeURIComponent(projectTitle)}&unstarted=1`)
	await expect(page.getByRole("row").filter({ hasText: projectTitle })).toBeVisible()
	await expect(page.getByRole("link", { name: "Review platform" })).toHaveCount(0)
})
