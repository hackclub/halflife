import { adminUsersRouter } from "@/lib/rpc/routers/admin"
import { adminBomRouter } from "@/lib/rpc/routers/admin-bom"
import { adminModerationRouter } from "@/lib/rpc/routers/admin-moderation"
import { adminOpsRouter } from "@/lib/rpc/routers/admin-ops"
import { adminProgramRouter } from "@/lib/rpc/routers/admin-program"
import { adminShopRouter } from "@/lib/rpc/routers/admin-shop"
import { adminTicketsRouter } from "@/lib/rpc/routers/admin-tickets"
import { feedRouter } from "@/lib/rpc/routers/feed"
import { grantCardsRouter } from "@/lib/rpc/routers/grant-cards"
import { handoffRouter } from "@/lib/rpc/routers/handoff"
import { lapseRouter } from "@/lib/rpc/routers/lapse"
import { meRouter } from "@/lib/rpc/routers/me"
import { onboardingRouter } from "@/lib/rpc/routers/onboarding"
import { projectBomRouter } from "@/lib/rpc/routers/project-bom"
import { projectCollabsRouter } from "@/lib/rpc/routers/project-collabs"
import { projectSessionsRouter } from "@/lib/rpc/routers/project-sessions"
import { projectsRouter } from "@/lib/rpc/routers/projects"
import { reportsRouter } from "@/lib/rpc/routers/reports"
import { reviewRouter } from "@/lib/rpc/routers/review"
import { shopRouter } from "@/lib/rpc/routers/shop"
import { unifiedChecksRouter } from "@/lib/rpc/routers/unified-checks"
import { unifiedNotesRouter } from "@/lib/rpc/routers/unified-notes"

/**
 * The RPC router, served from `/api/rpc`.
 *
 * Rest routes keep serving the endpoints that are not browser JSON calls – webhooks, integrations, multipart uploads, file downloads, better-auth – and the session-gated, payload-consuming browser calls move here one area at a time. The client imports only this router's type (`RouterClient<typeof appRouter>` in `lib/rpc/client`), so procedure renames and input/output changes are compile errors at every call site.
 */
export const appRouter = {
	admin: {
		...adminUsersRouter,
		...adminProgramRouter,
		...adminModerationRouter,
		...adminTicketsRouter,
		...adminOpsRouter,
		...adminBomRouter,
		grantCards: grantCardsRouter,
		shop: adminShopRouter,
	},
	feed: feedRouter,
	handoff: handoffRouter,
	lapse: lapseRouter,
	me: meRouter,
	onboarding: onboardingRouter,
	projects: { ...projectsRouter, ...projectSessionsRouter, ...projectBomRouter, ...projectCollabsRouter },
	reports: reportsRouter,
	review: { ...reviewRouter, ...unifiedChecksRouter, ...unifiedNotesRouter },
	shop: shopRouter,
}

export type AppRouter = typeof appRouter
