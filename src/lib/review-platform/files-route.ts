import "server-only"
import { NextResponse } from "next/server"
import { Phase } from "@/lib/enums"
import type { SessionUser } from "@/lib/guards"
import db from "@/lib/prisma8"
import { rateLimited } from "@/lib/rate-limit"
import { isConvertible, ModelConversion } from "@/lib/review-platform/model-conversion"
import { reviewRepoFrom } from "@/lib/review-platform/repo"
import { type RepoFiles, repoFilesFor } from "@/lib/review-platform/repo-files"
import { parseDbTimestamp } from "@/lib/time"

/**
 * What every `/api/reviews/[id]/files/*` route starts from: the submission's repository (GitHub, GitLab.com or Codeberg), checked the way the review screen checks it.
 *
 * The viewer reads `{ error: string }` on a failure (Fabricate's shape), not Half Life's `{ error: { code, message } }`, so these routes answer in that shape. The route's own guard has already required REVIEW_SUBMISSIONS; this adds the review screen's rule that nobody opens their own work here, and Fabricate's budget of 120 calls a minute per reviewer.
 */

export const filesError = (message: string, status: number): NextResponse =>
	NextResponse.json({ error: message }, { status })

export interface ShipMark {
	id: string
	kind: string
	reviewed_at: string | null
	status: string
	submitted_at: string
}

export async function submissionRepo(
	submissionId: string,
	user: SessionUser,
): Promise<{ files: RepoFiles; ships: ShipMark[] } | NextResponse> {
	if (rateLimited(`review-files:${user.id}`, { max: 120, windowMs: 60_000 }))
		return filesError("Too many requests, slow down.", 429)

	const submission = await db.orm.public.PhaseSubmission.whereUnique({ id: submissionId })
		.select("themeProjectId")
		.include("themeProject", proj => proj.select("deletedAt", "githubRepo", "userId"))
		.first()
	const project = submission?.themeProject
	if (!submission || !project || project.deletedAt || project.userId === user.id)
		return filesError("No such submission.", 404)

	const repo = reviewRepoFrom(project.githubRepo)
	if (!repo) return filesError("This project's repository isn't on GitHub, GitLab or Codeberg.", 404)

	const history = await db.orm.public.PhaseSubmission.where({ themeProjectId: submission.themeProjectId })
		.select("createdAt", "id", "phase", "resolvedAt", "resolvedResult")
		.orderBy(row => row.createdAt.asc())
		.all()
	const ships = history.map(row => ({
		id: row.id,
		kind: row.phase === Phase.DESIGN ? "design" : "build",
		reviewed_at: row.resolvedAt ? parseDbTimestamp(row.resolvedAt).toISOString() : null,
		status: row.resolvedResult ? row.resolvedResult.toLowerCase() : "pending",
		submitted_at: parseDbTimestamp(row.createdAt).toISOString(),
	}))

	const files = repoFilesFor(repo)
	const isPublic = await files.isPublic()
	if (isPublic === null) return filesError(missing(files), 404)
	if (!isPublic) return filesError(`Only public ${files.site} repositories can be opened here.`, 404)
	return { files, ships }
}

export const missing = (files: RepoFiles): string => `Couldn't read this repository from ${files.site}.`

/**
 * The file a request to FART names, checked the way Fabricate checks it: it must be one the action `accepts` in the repository as it stands, and the page must have loaded that same commit – a result from an older one would not be for the file the reviewer is looking at.
 */
export async function snapshotFile(
	files: RepoFiles,
	query: URLSearchParams,
	{ accepts, refusal, verb }: { accepts(path: string): boolean; refusal: string; verb: string },
): Promise<{ path: string; repo: string; sha: string } | NextResponse> {
	const path = query.get("path") ?? ""
	const sha = query.get("sha") ?? ""
	const snapshot = await files.snapshot()
	if (!snapshot) return filesError(missing(files), 404)
	if (!accepts(path) || !snapshot.files.some(file => file.path === path)) return filesError(refusal, 422)
	if (snapshot.sha !== sha)
		return filesError(`The repository changed since this page loaded. Reload it to ${verb} the latest version.`, 409)
	return { path, repo: snapshot.repo, sha }
}

/** The conversion a `convert` or `converted` request names. */
export async function conversionFor(files: RepoFiles, query: URLSearchParams): Promise<ModelConversion | NextResponse> {
	const file = await snapshotFile(files, query, {
		accepts: isConvertible,
		refusal: "That file can't be converted.",
		verb: "convert",
	})
	return file instanceof NextResponse ? file : new ModelConversion(file.repo, file.sha, file.path)
}
