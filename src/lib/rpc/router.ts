import { feedRouter } from "@/lib/rpc/routers/feed"
import { grantCardsRouter } from "@/lib/rpc/routers/grant-cards"
import { handoffRouter } from "@/lib/rpc/routers/handoff"
import { meRouter } from "@/lib/rpc/routers/me"
import { onboardingRouter } from "@/lib/rpc/routers/onboarding"
import { reviewRouter } from "@/lib/rpc/routers/review"
import { shopRouter } from "@/lib/rpc/routers/shop"

/**
 * The RPC router, served from `/api/rpc`.
 *
 * Rest routes keep serving the endpoints that are not browser JSON calls – webhooks, integrations, multipart uploads, file downloads, better-auth – and the session-gated, payload-consuming browser calls move here one area at a time. The client imports only this router's type (`RouterClient<typeof appRouter>` in `lib/rpc/client`), so procedure renames and input/output changes are compile errors at every call site.
 */
export const appRouter = {
	admin: {
		grantCards: grantCardsRouter,
	},
	feed: feedRouter,
	handoff: handoffRouter,
	me: meRouter,
	onboarding: onboardingRouter,
	review: reviewRouter,
	shop: shopRouter,
}

export type AppRouter = typeof appRouter
