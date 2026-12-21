import { expect, test } from "./fixtures"

test("the NPS follow-up opens from the corner card, can be closed, and keeps the saved score", async ({ openAs }) => {
	const { page } = await openAs({ onboarding: "complete" })
	await page.route("**/api/rpc/me/npsState", route => route.fulfill({ json: { json: { score: 7, textsDone: false } } }))

	let submitted = ""
	await page.route("**/api/rpc/me/submitNpsTexts", async route => {
		submitted = route.request().postData() ?? ""
		await route.fulfill({ json: { json: { saved: true } } })
	})

	await page.goto("/dashboard")

	const card = page.getByRole("button", { name: /Got 30 seconds to say more/ })
	const dialog = page.getByRole("dialog", { name: "Tell us more" })
	await expect(card).toBeVisible()
	await expect(dialog).toHaveCount(0)

	await card.click()
	await expect(dialog.getByRole("radio", { name: "7" })).toHaveAttribute("aria-checked", "true")

	const send = dialog.getByRole("button", { name: "Send feedback" })
	await expect(send).toBeDisabled()

	// The text answers are optional, so Escape closes the popup and leaves the card.
	await page.keyboard.press("Escape")
	await expect(dialog).toHaveCount(0)
	await card.click()

	await dialog.getByRole("radio", { name: "9" }).click()
	await dialog.getByLabel("What is going well?").fill("The trail is great")
	await expect(send).toBeEnabled()
	await send.click()

	await expect(dialog).toHaveCount(0)
	await expect(card).toHaveCount(0)
	const body: unknown = JSON.parse(submitted)
	expect(body).toMatchObject({ json: { howDoingWell: "The trail is great", howLikelyRecommend: 9 } })
})

test("dismissing the NPS corner card keeps it hidden", async ({ openAs }) => {
	const { page } = await openAs({ onboarding: "complete" })
	await page.route("**/api/rpc/me/npsState", route =>
		route.fulfill({ json: { json: { score: 7, scoredAt: Date.now() - 13 * 60 * 60 * 1000, textsDone: false } } }),
	)

	await page.goto("/dashboard")

	const card = page.getByRole("button", { name: /Got 30 seconds to say more/ })
	await page.getByRole("button", { name: "Dismiss the feedback card" }).click()
	await expect(card).toHaveCount(0)

	const state = page.waitForResponse("**/api/rpc/me/npsState")
	await page.reload()
	await state
	await expect(card).toHaveCount(0)
})

test("the NPS corner card cannot be dismissed just after scoring", async ({ openAs }) => {
	const { page } = await openAs({ onboarding: "complete" })
	await page.route("**/api/rpc/me/npsState", route =>
		route.fulfill({ json: { json: { score: 7, scoredAt: Date.now(), textsDone: false } } }),
	)

	await page.goto("/dashboard")

	await expect(page.getByRole("button", { name: /Got 30 seconds to say more/ })).toBeVisible()
	await expect(page.getByRole("button", { name: "Dismiss the feedback card" })).toHaveCount(0)
})
