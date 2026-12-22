import "server-only"
import { THEMES, WARMUP_WEEK_ID } from "@/lib/config/program"
import { displayName } from "@/lib/display-name"
import { Phase, PhaseStatus, PostStatus } from "@/lib/enums"
import { makerRecordings, rollUpHours } from "@/lib/hours"
import { round2 } from "@/lib/money"
import { hidePendingCuts } from "@/lib/pending-cuts"
import db from "@/lib/prisma8"
import {
	type ProjectPostRow,
	type ProjectSessionRow,
	reelItem,
	sessionItem,
	type TimelineItem,
} from "@/lib/queries/project-page"
import { withFields } from "@/lib/rows"
import { type ProjectThumbnail, projectThumbnail } from "@/lib/thumbnail"
import { parseDbTimestamp, parseNullableTimestamp } from "@/lib/time"
import { publicUrlFor } from "@/lib/uploads/r2"

/**
 * Someone else's project, as Explore's "See more" opens it.
 *
 * Only what is already public elsewhere: the entries Explore shows, the reels the Doomscroller shows (published ones – a hidden or processing reel is nobody's business but its author's), and the project's name, picture and repo link. No parts list, no repo checks, no review comments, no submissions: those are between the maker and their reviewer. Author by display name only, as lib/queries/community has it.
 */
export interface PublicProjectData {
	author: string
	/** The author's user id, so their name can open their profile. */
	authorId: string
	description: string
	/** The project's own repo link, as the maker saved it, or null until they add one. */
	githubRepo: string | null
	/** What the project is worth, on the same accounting as the owner's page and their profile. */
	hours: number
	id: string
	/**
	 * The same total, split the way it is decided: one design hand-in and one build hand-in, each with what the maker has logged and whether a reviewer has signed it off. A project's headline figure spans both weeks and, until both are decided, is mostly claims – which is the number that reads as though it were approved.
	 */
	phaseHours: { approvedHours: number | null; handsIn: boolean; hours: number; phase: "design" | "build" }[]
	thumbnail: ProjectThumbnail | null
	timeline: TimelineItem[]
	title: string
	/** 1-based design week the theme runs in, or 0 for a warm-up project. */
	weekId: number
}

export async function getPublicProjectPage(id: string): Promise<PublicProjectData | null> {
	const fetched = await db.orm.public.ThemeProject.where({ deletedAt: null, id })
		.select(
			"approvedHours",
			"buildStatus",
			"coverImageKey",
			"description",
			"designApprovedHours",
			"designStatus",
			"githubRepo",
			"id",
			"namedAt",
			"theme",
			"title",
		)
		.include("posts", posts =>
			posts
				.select("caption", "createdAt", "id", "objectKey", "publishedAt", "status", "thumbnailKey")
				.where({ deletedAt: null, status: PostStatus.PUBLISHED }),
		)
		.include("hackatimeLinks", links =>
			links.select(
				"cachedOverlap",
				"cachedPairOverlap",
				"cachedSeconds",
				"claimedSecondsAtReview",
				"hackatimeProject",
				"hoursApproved",
				"phase",
				"reviewedAt",
			),
		)
		.include("submissions", submissions => submissions.select("createdAt", "phase"))
		.include("user", owner => owner.select("bannedAt", "displayName", "id", "name"))
		.include("workSessions", sessions =>
			sessions
				.select(
					"content",
					"createdAt",
					"hoursApproved",
					"hoursClaimed",
					"hoursSource",
					"id",
					"phase",
					"reviewedAt",
					"title",
				)
				.where({ deletedAt: null })
				.include("timelapses", timelapse =>
					timelapse
						.select(
							"coveredSeconds",
							"externalId",
							"hackatimeProject",
							"id",
							"playbackUrl",
							"recordedAt",
							"thumbnailUrl",
						)
						.orderBy(t => t.createdAt.asc()),
				),
		)
		.first()
	// A row nobody has started is a placeholder made at sign-up, not a project – the same test the trail uses when
	// it lists projects, rather than the analytics stamp: a submitted and approved project is started even if the
	// stamp never landed, and anyone holding a grant-card link to it should not land on "No such project".
	// A banned member's projects leave the public site with the rest of their trail, as their profile does, rather than staying readable by URL.
	if (!fetched?.user || fetched.user.bannedAt) return null
	const started =
		fetched.namedAt !== null
		|| Boolean(fetched.description?.trim())
		|| fetched.designStatus !== PhaseStatus.draft
		|| fetched.buildStatus !== PhaseStatus.draft
	if (!started) return null
	const workSessions = hidePendingCuts(fetched.workSessions, () => fetched)
	const hackatimeLinks = hidePendingCuts(fetched.hackatimeLinks, () => fetched)
	const { user, ...rest } = fetched
	const project = {
		...rest,
		posts: fetched.posts.map(
			(post): ProjectPostRow =>
				withFields(post, {
					createdAt: parseDbTimestamp(post.createdAt),
					publishedAt: parseNullableTimestamp(post.publishedAt),
				}),
		),
		user,
		workSessions: workSessions.map(
			(session): ProjectSessionRow => withFields(session, { createdAt: parseDbTimestamp(session.createdAt) }),
		),
	}

	// Every recording the owner holds under a Hackatime project name, on any project, phase or entry, so a link here is deduplicated against a clip journalled on another week exactly as it is on their own page.
	const recordings = await makerRecordings(db, user.id)

	// The same total the owner's page and their profile show. A visitor reading only the journal entries would see a
	// different number from the one beside the same project on the maker's profile, which is the discrepancy this answers.
	const phaseHours = (phase: Phase) =>
		rollUpHours(
			workSessions
				.filter(session => session.phase === phase)
				.map(session => ({
					hoursApproved: session.hoursApproved,
					hoursClaimed: session.hoursClaimed,
					hoursSource: session.hoursSource,
				})),
			hackatimeLinks.filter(link => link.phase === phase),
			phase === Phase.DESIGN ? fetched.designApprovedHours : fetched.approvedHours,
			recordings,
		).effectiveHours
	const hours = round2(phaseHours(Phase.DESIGN) + phaseHours(Phase.BUILD))
	const phaseApproved = (phase: Phase) =>
		(phase === Phase.DESIGN ? fetched.designApprovedHours : fetched.approvedHours) ?? null

	const themeIndex = THEMES.findIndex(t => t.id === project.theme)
	const timeline = [...project.workSessions.map(sessionItem), ...project.posts.map(reelItem)].toSorted(
		(a, b) => b.at - a.at || b.id.localeCompare(a.id),
	)

	return {
		author: displayName(project.user, "A maker"),
		authorId: project.user.id,
		description: project.description ?? "",
		githubRepo: project.githubRepo,
		hours,
		id: project.id,
		phaseHours: ([Phase.DESIGN, Phase.BUILD] as const).map(phase => ({
			approvedHours: phaseApproved(phase),
			handsIn: (phase === Phase.DESIGN ? fetched.designStatus : fetched.buildStatus) !== PhaseStatus.draft,
			hours: phaseHours(phase),
			phase: phase === Phase.DESIGN ? "design" : "build",
		})),
		thumbnail: projectThumbnail(
			publicUrlFor(project.coverImageKey),
			project.workSessions,
			project.posts.map(p => ({
				createdAt: p.createdAt,
				thumbnailUrl: publicUrlFor(p.thumbnailKey),
				videoUrl: publicUrlFor(p.objectKey),
			})),
		),
		timeline,
		title: project.title,
		weekId: themeIndex === -1 ? WARMUP_WEEK_ID : themeIndex + 1,
	}
}
