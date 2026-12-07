import { sessionCookieName } from "./auth"
import { e2eBaseUrl } from "./env"
import { expect, test } from "./fixtures"

const landingUrl = `${e2eBaseUrl}/`

test("a signed-out visitor is sent to the landing page", async ({ page }) => {
	await page.goto("/dashboard")

	await expect(page).toHaveURL(landingUrl)
	await expect(page.getByPlaceholder("email address").first()).toBeVisible()
})

test("a forged session cookie is rejected and cleared", async ({ page }) => {
	await page.context().addCookies([
		{
			domain: new URL(e2eBaseUrl).hostname,
			expires: Math.floor(Date.now() / 1000) + 60,
			httpOnly: true,
			name: sessionCookieName,
			path: "/",
			sameSite: "Lax",
			secure: true,
			value: "forged-token.not-a-valid-signature",
		},
	])

	await page.goto("/dashboard")

	await expect(page).toHaveURL(landingUrl)
	const cookies = await page.context().cookies()
	expect(cookies.find(cookie => cookie.name === sessionCookieName)).toBeUndefined()
})

test("a participant cannot reach staff pages", async ({ participant }) => {
	for (const path of ["/admin", "/admin/disputes"]) {
		const response = await participant.goto(path)
		expect(response?.status()).toBe(404)
	}
})

test("a participant gets the app's own 404 at /reviews", async ({ participant }) => {
	for (const path of ["/reviews", "/reviews/abc"]) {
		const response = await participant.goto(path)
		expect(response?.status()).toBe(404)
		await expect(participant.getByRole("heading", { level: 1, name: "this page isn’t on the map" })).toHaveCount(1)
		await expect(participant.getByText("could not be found")).toHaveCount(0)
	}
})

test("an admin sees the admin overview", async ({ admin }) => {
	const response = await admin.goto("/admin")

	expect(response?.status()).toBe(200)
	await expect(admin.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible()
})

test("a reviewer sees the review queue", async ({ reviewer }) => {
	const response = await reviewer.goto("/reviews")

	expect(response?.status()).toBe(200)
	await expect(reviewer.getByRole("heading", { level: 1, name: "Review queue" })).toBeVisible()
})

test("a reviewer can open the disputes queue in the admin panel", async ({ reviewer }) => {
	const response = await reviewer.goto("/admin/disputes")

	expect(response?.status()).toBe(200)
	await expect(reviewer.getByRole("heading", { level: 1, name: "Disputes" })).toBeVisible()
	// The admin frame's own sidebar is the way in, and it carries the section for a reviewer.
	await expect(reviewer.getByRole("link", { exact: true, name: "Disputes" })).toBeVisible()
})

test("the review console's old disputes address forwards to the admin panel", async ({ reviewer }) => {
	await reviewer.goto("/review/disputes")

	await expect(reviewer).toHaveURL(`${e2eBaseUrl}/admin/disputes`)
})

test("a participant can sign out", async ({ participant }) => {
	await participant.goto("/dashboard")
	await participant.getByRole("button", { name: "Log out" }).click()

	await expect(participant).toHaveURL(landingUrl)

	// The guard must agree, not just the client-side navigation.
	await participant.goto("/dashboard")
	await expect(participant).toHaveURL(landingUrl)
})
