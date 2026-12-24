"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { lazy, type ReactNode, Suspense, useState } from "react"
import { saveUnified } from "@/components/review/api"
import { FeaturesDraft } from "@/components/review/FeaturesDraft"
import { ScreenshotPicker, sameList } from "@/components/review/ScreenshotPicker"
import { T2HandInTabs } from "@/components/review/T2HandInTabs"
import { reviewerNote, UnifiedFieldInput } from "@/components/review/UnifiedFieldInput"
import { UnifiedNotes } from "@/components/review/UnifiedNotes"
import { FormErrors, isSafeUrl, Paper, SafeLink, StatusTag, TierTag } from "@/components/review/ui"
import { HIDDEN, JUSTIFICATION_KEY, type Layout, REQUIRED, TABS, type Tab } from "@/components/review/unified-layout"
import { HardLink } from "@/components/site/HardLink"
import type { T2Checks } from "@/lib/review-checks/results"
import {
	hoursJustificationIn,
	technicalFeaturesIn,
	withHoursJustification,
	withTechnicalFeatures,
} from "@/lib/review-platform/justification"
import { githubRepoFrom } from "@/lib/review-platform/repo"
import type { ReviewDetail, ReviewViewer, UnifiedReviewDetail } from "@/lib/review-platform/types"
import { rpcErrorMessage } from "@/lib/rpc/client"

const FileViewer = lazy(() => import("@/components/review/FileViewer"))

/** The maker's age today from an HCA birthday (`YYYY-MM-DD`), or null when there is none to read. */
function ageFrom(birthday: string): number | null {
	const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(birthday.trim())
	if (!match) return null
	const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])]
	const now = new Date()
	const hadBirthday = now.getMonth() + 1 > m || (now.getMonth() + 1 === m && now.getDate() >= d)
	return now.getFullYear() - y - (hadBirthday ? 0 : 1)
}

/** The justification to show once the server has written it again: the new one, with the technical features the admin typed or swapped in when those are all they changed. Any other edit is left as they wrote it. */
function keepFeatures(typed: string | undefined, before: string | undefined, now: string): string {
	if (typed === undefined || before === undefined || typed === before) return now
	const features = technicalFeaturesIn(typed)
	return withTechnicalFeatures(before, features) === typed ? withTechnicalFeatures(now, features) : typed
}

/**
 * T2: a website approval's Airtable fields, checked and corrected by an admin before it goes to the unified database. Fabricate's `Admin/UnifiedReviews/Show`, on Half Life's row.
 *
 * Every field starts at what Half Life writes on its own, or at an override an admin saved earlier; "reset" puts the generated value back. Saving writes the fields to the row; approving writes them and ticks `Automation - Submit to Unified YSWS`, then moves on to the next approval waiting.
 *
 * `checks` are Claude's drafts of a design's technical features and deflation, null for a build. `check` is the unified database's duplicate lookup and `hours` the approval's journal and deflation summary, both streamed in by the page so a slow read does not hold up the form. `query` is the dashboard's filters as a search string ("" or "?reviewer=…"), kept on every link back into the queue.
 */
export function UnifiedReview({
	check,
	checks,
	detail,
	hours,
	query,
	review,
	reviewViewer,
}: {
	check: ReactNode
	checks: T2Checks | null
	detail: UnifiedReviewDetail
	hours: ReactNode
	query: string
	/** The hand-in as the review screen reads it, for the Journal tab. */
	review: Promise<ReviewDetail | null>
	reviewViewer: ReviewViewer
}) {
	return (
		<UnifiedReviewInner
			check={check}
			checks={checks}
			detail={detail}
			hours={hours}
			key={detail.id}
			query={query}
			review={review}
			reviewViewer={reviewViewer}
		/>
	)
}

function UnifiedReviewInner({
	check,
	checks,
	detail,
	hours,
	query,
	review,
	reviewViewer,
}: {
	check: ReactNode
	checks: T2Checks | null
	detail: UnifiedReviewDetail
	hours: ReactNode
	query: string
	/** The hand-in as the review screen reads it, for the Journal tab. */
	review: Promise<ReviewDetail | null>
	reviewViewer: ReviewViewer
}) {
	const router = useRouter()
	const initial = Object.fromEntries(detail.fields.map(column => [column.key, column.value]))
	const [values, setValues] = useState<{ [_: string]: string }>(initial)
	// Re-deflating in the Journal tab rewrites the hours and justification on the server. When the page refreshes with new values, a field the admin hasn't touched takes the new one; one they edited keeps their text.
	const [serverShown, setServerShown] = useState(initial)
	if (detail.fields.some(column => column.value !== serverShown[column.key])) {
		setValues(current =>
			Object.fromEntries(
				detail.fields.map(column => [
					column.key,
					column.key === JUSTIFICATION_KEY
						? keepFeatures(current[column.key], serverShown[column.key], column.value)
						: current[column.key] === serverShown[column.key]
							? column.value
							: (current[column.key] ?? column.value),
				]),
			),
		)
		setServerShown(initial)
	}
	const [screenshots, setScreenshots] = useState<string[]>(detail.screenshots)
	const [busy, setBusy] = useState(false)
	const [errors, setErrors] = useState<string[]>([])
	const [saved, setSaved] = useState(false)
	const [expanded, setExpanded] = useState(false)
	const [tab, setTab] = useState<Tab>("record")
	// The file viewer and the journal's players are heavy, so each mounts the first time its tab opens and then stays.
	const [opened, setOpened] = useState<ReadonlySet<Tab>>(new Set(["record"]))
	function showTab(next: Tab): void {
		setTab(next)
		setOpened(current => (current.has(next) ? current : new Set([...current, next])))
	}

	const byKey = new Map(detail.fields.map(column => [column.key, column]))
	// A design's code and playable URLs are its repo, set at hand-in, so they sit with the other fields.
	const shown: readonly Layout[] =
		detail.kind === "design" ? REQUIRED.filter(l => l.key !== "codeUrl" && l.key !== "playableUrl") : REQUIRED
	const laidOut = new Set([...shown.map(layout => layout.key), ...HIDDEN])
	const other: Layout[] = detail.fields.filter(column => !laidOut.has(column.key)).map(column => ({ key: column.key }))
	const age = ageFrom(initial.birthday ?? "")
	const currentValue = (key: string): string => values[key] ?? ""
	const edited = (key: string): boolean => currentValue(key).trim() !== (byKey.get(key)?.generated ?? "").trim()
	const otherEdited = other.filter(layout => edited(layout.key)).length
	const dirty =
		detail.fields.some(column => currentValue(column.key) !== column.value)
		|| !sameList(screenshots, detail.screenshots)
	const sent = detail.sent !== null
	const outsideAge = age === null || age < 13 || age > 18
	const notGithub = detail.kind === "design" && githubRepoFrom(currentValue("codeUrl")) === null
	const hasFlags =
		detail.kind === "build"
		|| notGithub
		|| sent
		|| outsideAge
		|| detail.hackatimeBanned
		|| detail.airtableProblem !== null

	function setField(key: string, value: string): void {
		setValues(current => ({ ...current, [key]: value }))
		setSaved(false)
	}

	async function submit(approve: boolean): Promise<void> {
		setErrors([])
		setBusy(true)
		try {
			await saveUnified(detail.id, { approve, fields: values, screenshots })
			if (approve) {
				router.push(detail.nextId ? `/reviews/unified/${detail.nextId}${query}` : `/reviews/unified${query}`)
				router.refresh()
				return
			}
			setSaved(true)
			router.refresh()
		} catch (err) {
			setErrors([rpcErrorMessage(err, "Couldn't save to Airtable")])
		} finally {
			setBusy(false)
		}
	}

	function fieldInput(layout: Layout) {
		const def = byKey.get(layout.key)
		if (!def) return null
		return (
			<UnifiedFieldInput
				def={def}
				edited={edited(layout.key)}
				expanded={expanded}
				key={layout.key}
				layout={layout}
				onChange={value => setField(layout.key, value)}
				onReset={() => setField(layout.key, def.generated)}
				onToggleExpanded={() => setExpanded(open => !open)}
				value={currentValue(layout.key)}
			/>
		)
	}

	const justification = currentValue(JUSTIFICATION_KEY)
	const reviewerNotes = [
		// A build's account carries no technical features: it is judged on its demo.
		detail.kind === "build"
			? null
			: reviewerNote("technicalFeatures", "Technical features", technicalFeaturesIn(justification), 4, {
					onChange: value => setField(JUSTIFICATION_KEY, withTechnicalFeatures(justification, value)),
					rows: 3,
				}),
		checks && (checks.features.status !== "pending" || !sent) ? (
			<FeaturesDraft
				check={checks.features}
				justification={justification}
				key="features-draft"
				onChange={value => setField(JUSTIFICATION_KEY, value)}
				reviewId={detail.id}
			/>
		) : null,
		reviewerNote("feedback", "Message to the maker", detail.reviewerMessage, 2, { rows: 6 }),
		reviewerNote("hoursJustification", "Hours justification", hoursJustificationIn(justification), 2, {
			onChange: value => setField(JUSTIFICATION_KEY, withHoursJustification(justification, value)),
			rows: 6,
		}),
	]

	return (
		<>
			<nav aria-label="T2 review" className="tabs tabs--review unified__bar">
				<Link aria-label="Back to T2" className="tabs__back" href={`/reviews/unified${query}`}>
					←
				</Link>
				{TABS.map(([id, label]) => (
					<button
						aria-pressed={tab === id}
						className={tab === id ? "tabs__tab is-active" : "tabs__tab"}
						key={id}
						onClick={() => showTab(id)}
						type="button"
					>
						{label}
					</button>
				))}
				<div className="tabs__aside">
					<span className="tabs__last">
						{detail.position === null ? "T2 review" : `T2 ${detail.position} of ${detail.total}`}
					</span>
					<HardLink className="btn btn--outline" href={`/projects/${detail.projectId}`}>
						Project
					</HardLink>
					<Link
						className="btn btn--outline"
						href={`/reviews/${detail.submissionId}`}
						rel="noopener noreferrer"
						target="_blank"
					>
						Approved review
					</Link>
					{isSafeUrl(currentValue("codeUrl")) ? (
						<SafeLink className="btn btn--outline" href={currentValue("codeUrl")}>
							Repo
						</SafeLink>
					) : null}
					{detail.kind === "build" && isSafeUrl(currentValue("playableUrl")) ? (
						<SafeLink className="btn btn--outline" href={currentValue("playableUrl")}>
							Demo
						</SafeLink>
					) : null}
					{detail.nextId ? (
						<Link className="btn btn--outline" href={`/reviews/unified/${detail.nextId}${query}`} prefetch>
							Skip
						</Link>
					) : null}
				</div>
			</nav>
			{opened.has("files") ? (
				<div
					className={tab === "files" ? "review-layout review-layout--files unified__panel" : "unified__panel"}
					hidden={tab !== "files"}
				>
					<div className="review-layout__main review-files">
						<Suspense fallback={<p className="field__hint">Loading the file viewer…</p>}>
							<FileViewer repo={currentValue("codeUrl")} submissionId={detail.submissionId} />
						</Suspense>
					</div>
				</div>
			) : null}
			<T2HandInTabs
				ai={checks ? { check: checks.deflation, reviewId: detail.id } : undefined}
				opened={opened}
				review={review}
				submissionId={detail.submissionId}
				tab={tab}
				viewer={reviewViewer}
			/>
			<form
				className="unified"
				hidden={tab !== "record"}
				onSubmit={e => {
					e.preventDefault()
					void submit(true)
				}}
			>
				<Paper variant="tight">
					<section aria-labelledby="unified-project" className="unified__section">
						<header className="unified__summary">
							<h1 className="unified__title" id="unified-project">
								{detail.projectName}
							</h1>
							<p className="unified__meta">
								<StatusTag status={detail.kind} />
								{detail.kind === "design" ? (
									<>
										{" "}
										<TierTag tier={detail.tier} />
									</>
								) : null}{" "}
								{detail.makerName} · {detail.claimedHours}h claimed
							</p>
							<p className="unified__approver" title={`Approved by ${detail.reviewerName} on ${detail.reviewedAt}`}>
								{detail.reviewerName}
							</p>
						</header>
						<div className="unified__fields">
							{shown.filter(layout => layout.section === "project").map(fieldInput)}
						</div>
					</section>
					<section aria-labelledby="unified-maker" className="unified__section">
						<h2 className="unified__reviewer-head" id="unified-maker">
							Maker
						</h2>
						<div className="unified__fields">{shown.filter(layout => layout.section === "maker").map(fieldInput)}</div>
					</section>
					<section aria-labelledby="unified-reviewer" className="unified__section unified__reviewer">
						<h2 className="unified__reviewer-head" id="unified-reviewer">
							What {detail.reviewerName} wrote
						</h2>
						<div className="unified__fields">{reviewerNotes}</div>
					</section>
					<div className="unified__fields">
						{shown.filter(layout => layout.key === JUSTIFICATION_KEY).map(fieldInput)}
					</div>
					{other.length > 0 ? (
						<details className="unified__section unified__other">
							<summary>
								<h2 className="unified__reviewer-head">
									Other fields ({other.length}){otherEdited > 0 ? ` · ${otherEdited} edited` : ""}
								</h2>
							</summary>
							<div className="unified__fields">{other.map(fieldInput)}</div>
						</details>
					) : null}
				</Paper>
				<div className="unified__side">
					<div className="unified__strip">
						{hasFlags ? (
							<div className="unified__flags">
								{detail.kind === "build" ? (
									<Paper variant="flag">
										<p className="field__hint">
											Build hand-in.{" "}
											{detail.designSentAt
												? `The design went to Unified on ${detail.designSentAt}.`
												: "The design hasn't been sent to Unified yet, so check it first."}{" "}
											The Playable URL is the build demo video.{" "}
											{currentValue("playableUrl").trim() === ""
												? detail.buildFailureWriteup
													? "This build was handed in with a write-up instead of a demo video, so there is no Playable URL to send."
													: "No playable video URL was generated for this build, so it cannot be sent to Unified until one is added below."
												: null}
										</p>
									</Paper>
								) : null}
								{notGithub ? (
									<Paper variant="flag">
										<p className="field__hint">
											{currentValue("codeUrl").trim() === ""
												? "This design has no code URL."
												: `The code URL isn't a GitHub repo link: ${currentValue("codeUrl")}`}
										</p>
									</Paper>
								) : null}
								{sent ? (
									<Paper variant="flag">
										<p className="field__hint">
											Sent to Unified on {detail.sent?.at}
											{detail.sent?.by ? ` by ${detail.sent.by}` : " (ticked in Airtable, not from T2)"}. Saving still
											writes the fields to the row.
										</p>
									</Paper>
								) : null}
								{outsideAge ? (
									<Paper variant="flag">
										<p className="field__hint">
											{age === null
												? "No birthday on file for this maker, so their age can't be checked."
												: `This maker is ${age}, outside 13–18.`}
										</p>
									</Paper>
								) : null}
								{detail.hackatimeBanned ? (
									<p className="field__error" role="alert">
										This maker is banned on Hackatime, so this can&rsquo;t be sent to Unified.
									</p>
								) : null}
								{detail.airtableProblem ? (
									<p className="field__error" role="alert">
										{detail.airtableProblem}
									</p>
								) : null}
							</div>
						) : null}
						<Paper variant="tight">
							<UnifiedNotes notes={detail.notes} reviewId={detail.id} />
						</Paper>
					</div>
					<Paper variant="tight">
						<ScreenshotPicker
							generated={detail.generatedScreenshots}
							max={detail.maxScreenshots}
							onChange={urls => {
								setScreenshots(urls)
								setSaved(false)
							}}
							options={detail.screenshotOptions}
							previews={detail.screenshotPreviews}
							value={screenshots}
						/>
						{hours}
						{check}
						<FormErrors errors={errors} />
						<div className="form__actions">
							<button
								className="btn btn--ink btn--approve"
								disabled={
									busy
									|| sent
									|| detail.hackatimeBanned
									|| detail.airtableProblem !== null
									|| screenshots.length === 0
									|| (detail.kind === "build"
										&& currentValue("playableUrl").trim() === ""
										&& !detail.buildFailureWriteup)
								}
								type="submit"
							>
								Approve T2 &amp; submit to Unified
							</button>
							<button
								className="btn btn--outline"
								disabled={busy || !dirty || detail.airtableProblem !== null}
								onClick={() => void submit(false)}
								type="button"
							>
								Save
							</button>
							{saved && !dirty ? <span className="field__hint">Saved to Airtable.</span> : null}
						</div>
					</Paper>
				</div>
			</form>
		</>
	)
}
