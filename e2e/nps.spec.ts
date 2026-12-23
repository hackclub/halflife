import type { Page } from "@playwright/test"
import { expect, test } from "./fixtures"

const cardOn = (page: Page) => page.getByRole("button", { name: /Got 30 seconds to tell us/ })
const formOn = (page: Page) => page.getByRole("dialog", { name: "How is Half Life going?" })

const answerState = (page: Page, state: { score: number | null; textsDone: boolean }): Promise<unknown> =>
	page.route("**/api/rpc/me/npsState", route => route.fulfill({ json: { json: state } }))

/** Saves nothing, and hands back what the form sent. */
async function catchSubmit(page: Page): Promise<() => unknown> {
	let submitted = ""
	await page.route("**/api/rpc/me/submitNps", async route => {
		submitted = route.request().postData() ?? ""
		await route.fulfill({ json: { json: { saved: true } } })
	})
	return (): unknown => JSON.parse(submitted)
}

test("the NPS form opens only from the corner card, and a score alone can be sent", async ({ openAs }) => {
	const { page } = await openAs({ onboarding: "complete" })
	await answerState(page, { score: null, textsDone: false })
	const submitted = await catchSubmit(page)
	await page.goto("/dashboard")

	const card = cardOn(page)
	const form = formOn(page)
	await expect(card).toBeVisible()
	await expect(form).toHaveCount(0)

	await card.click()
	const send = form.getByRole("button", { name: "Send feedback" })
	await expect(send).toBeDisabled()

	await page.keyboard.press("Escape")
	await expect(form).toHaveCount(0)
	await card.click()

	await form.getByRole("radio", { name: "9" }).click()
	await send.click()
	await expect(form).toHaveCount(0)
	await expect(card).toHaveCount(0)
	expect(submitted()).toEqual({ json: { howLikelyRecommend: 9 } })

	// Sent once is enough: a score with no text does not bring the card back.
	const state = page.waitForResponse("**/api/rpc/me/npsState")
	await page.reload()
	await state
	await expect(card).toHaveCount(0)
})

test("a text answer is sent without the score saved earlier", async ({ openAs }) => {
	const { page } = await openAs({ onboarding: "complete" })
	await answerState(page, { score: 7, textsDone: false })
	const submitted = await catchSubmit(page)
	await page.goto("/dashboard")

	await cardOn(page).click()
	const form = formOn(page)
	await expect(form.getByRole("radio", { name: "7" })).toHaveAttribute("aria-checked", "true")
	await form.getByLabel("What is going well?").fill("The trail is great")
	await form.getByRole("button", { name: "Send feedback" }).click()

	await expect(form).toHaveCount(0)
	expect(submitted()).toEqual({ json: { howDoingWell: "The trail is great" } })
})

test("dismissing the NPS corner card keeps it hidden", async ({ openAs }) => {
	const { page } = await openAs({ onboarding: "complete" })
	await answerState(page, { score: null, textsDone: false })
	await page.goto("/dashboard")

	await page.getByRole("button", { name: "Dismiss the feedback card" }).click()
	await expect(cardOn(page)).toHaveCount(0)

	const state = page.waitForResponse("**/api/rpc/me/npsState")
	await page.reload()
	await state
	await expect(cardOn(page)).toHaveCount(0)
})
