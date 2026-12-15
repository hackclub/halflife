import { STARTER_PROJECTS } from "@/lib/config/onboarding"
import { isTierId } from "@/lib/config/tiers"
import { githubRepoFrom } from "@/lib/review-platform/repo"

/** The queue's narrowing filters, each null or "" for everything. */
export interface QueueFacets {
	/** "any" for every starter, "none" for the maker's own idea, or one starter's id. */
	starter: string
	/** The tier the row's badge shows: the approved tier once there is one, the requested tier before. */
	tier: number | null
	/** The program week the submission is scheduled for – its theme's week, not the week it was handed in. */
	week: number | null
}

/** The filters that pick which ships a reviewer works through: the queue's, and the review screen's "next ship", which follows them. */
export interface QueueFilters extends QueueFacets {
	/** "" for every ship, or only those the queue tags flagged (see `flaggedProjects`), or only those it doesn't. */
	flagged: "" | "yes" | "no"
	/** Designs unless builds were asked for: there is no mixed view. */
	kind: "design" | "build"
	/** "" for every ship, or free text matched against the project, its repo and its maker (see `queueSearchFrom`). */
	q: string
	/** "" for every ship, "first" for a project's first hand-in of the phase, or "resub" for one that follows an earlier hand-in (see `resubmissionIds`). */
	round: "" | "first" | "resub"
	/** "" for every ship, "7d" for hand-ins submitted at least seven days ago (the age the queue's tone already calls bad), or "14d" for those past the first-review target (`FIRST_REVIEW_TARGET_DAYS`). */
	waiting: "" | "7d" | "14d"
}

/** What a queue search looks for: an id to match exactly, and text to match anywhere in the project's title, repo or maker's names. */
export interface QueueSearch {
	id: string | null
	text: string | null
}

/**
 * A search box's text as something to match: a pasted project or review link becomes its id, a GitHub link its `owner/repo` (which matches however the maker wrote the repo), and anything else is matched as typed, `@` dropped from a Slack handle.
 */
export function queueSearchFrom(q: string): QueueSearch | null {
	const raw = q.trim()
	if (!raw) return null
	const repo = githubRepoFrom(raw)
	if (repo) return { id: null, text: repo }
	if (/^https?:\/\//i.test(raw))
		try {
			const [section, id] = new URL(raw).pathname.split("/").filter(Boolean)
			if (id && (section === "projects" || section === "review" || section === "reviews")) return { id, text: null }
		} catch {
			// Not a link after all: matched as text below.
		}
	const text = raw.replace(/^@/, "")
	return { id: text, text }
}

export const isStarterFilter = (value: string | undefined): value is string =>
	value === "any" || value === "none" || STARTER_PROJECTS.some(starter => starter.id === value)

export function queueFiltersFrom(params: {
	flagged?: string
	kind?: string
	q?: string
	round?: string
	starter?: string
	tier?: string
	waiting?: string
	week?: string
}): QueueFilters {
	const tier = Number(params.tier)
	return {
		flagged: params.flagged === "yes" || params.flagged === "no" ? params.flagged : "",
		kind: params.kind === "build" ? "build" : "design",
		q: (params.q ?? "").trim().slice(0, 200),
		round: params.round === "first" || params.round === "resub" ? params.round : "",
		starter: isStarterFilter(params.starter) ? params.starter : "",
		tier: isTierId(tier) ? tier : null,
		waiting: params.waiting === "7d" || params.waiting === "14d" ? params.waiting : "",
		week: /^\d{1,2}$/.test(params.week ?? "") ? Number(params.week) : null,
	}
}

/** The filters as query parameters, so the queue's links carry them onto the review screen and back. */
export function queueFilterParams(filters: QueueFilters): URLSearchParams {
	const params = new URLSearchParams()
	if (filters.kind === "build") params.set("kind", "build")
	if (filters.flagged) params.set("flagged", filters.flagged)
	if (filters.round) params.set("round", filters.round)
	if (filters.week !== null) params.set("week", String(filters.week))
	if (filters.tier !== null) params.set("tier", String(filters.tier))
	if (filters.starter) params.set("starter", filters.starter)
	if (filters.waiting) params.set("waiting", filters.waiting)
	if (filters.q) params.set("q", filters.q)
	return params
}
