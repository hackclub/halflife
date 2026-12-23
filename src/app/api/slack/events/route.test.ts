import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test"
import crypto from "node:crypto"

const nextServer = await import("next/server")

let work: Promise<void> | null = null
void mock.module("next/server", () => ({
	...nextServer,
	after: (run: () => Promise<void>) => {
		work = run()
	},
}))
void mock.module("@/lib/prisma8", () => ({
	default: {
		orm: {
			public: {
				HelpTicket: {
					create: () => Promise.resolve({}),
					where: () => ({ aggregate: () => Promise.resolve({ count: 0 }) }),
				},
				SlackEventDelivery: { create: () => Promise.resolve({}) },
			},
		},
	},
	isUniqueViolation: () => false,
}))

const { POST } = await import("@/app/api/slack/events/route")

const ENV = {
	SLACK_BOT_TOKEN: "xoxb-test",
	SLACK_HELP_CHANNEL_ID: "CHELP",
	SLACK_SIGNING_SECRET: "signing-secret",
	SLACK_TICKETS_CHANNEL_ID: "CTICKETS",
}
const before = { ...process.env }
const realFetch = globalThis.fetch
const posted: unknown[] = []

/** Slack, with a `chat.getPermalink` that answers whatever the test gives it. */
function slackAnswers(permalink: () => Response): void {
	const answer = (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
		const method = String(url instanceof Request ? url.url : url)
		if (method.includes("chat.getPermalink")) return Promise.resolve(permalink())
		if (method.includes("chat.postMessage"))
			posted.push(JSON.parse(typeof init?.body === "string" ? init.body : "null"))
		return Promise.resolve(Response.json({ ok: true, ts: "2.0" }))
	}
	globalThis.fetch = answer
}

function helpMessage(): Request {
	const body = JSON.stringify({
		event: { channel: "CHELP", text: "help", ts: "1.0", type: "message", user: "U1" },
		event_id: "Ev1",
		type: "event_callback",
	})
	const at = String(Math.floor(Date.now() / 1000))
	const signature = crypto.createHmac("sha256", ENV.SLACK_SIGNING_SECRET).update(`v0:${at}:${body}`).digest("hex")
	return new Request("http://localhost/api/slack/events", {
		body,
		headers: { "x-slack-request-timestamp": at, "x-slack-signature": `v0=${signature}` },
		method: "POST",
	})
}

beforeEach(() => {
	Object.assign(process.env, ENV)
	posted.length = 0
	work = null
})

afterAll(() => {
	globalThis.fetch = realFetch
	for (const key of Object.keys(ENV)) delete process.env[key]
	Object.assign(process.env, before)
})

describe("a question in the help channel", () => {
	test("still opens a ticket when Slack cannot give its permalink", async () => {
		slackAnswers(() => new Response("<html>bad gateway</html>", { status: 502 }))
		expect((await POST(helpMessage())).status).toBe(200)
		await work
		expect(posted[0]).toMatchObject({ channel: "CTICKETS", text: "New ticket from <@U1>" })
	})

	test("links the question when it can", async () => {
		slackAnswers(() => Response.json({ ok: true, permalink: "https://slack.example/p1" }))
		await POST(helpMessage())
		await work
		expect(posted[0]).toMatchObject({ text: "New ticket from <@U1>: https://slack.example/p1" })
	})
})
