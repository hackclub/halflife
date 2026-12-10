"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { lazy, type ReactNode, Suspense, useState } from "react"
import { saveUnified } from "@/components/review/api"
import { ScreenshotPicker, sameList } from "@/components/review/ScreenshotPicker"
import { T2HandInTabs } from "@/components/review/T2HandInTabs"
import { UnifiedNotes } from "@/components/review/UnifiedNotes"
import { FormErrors, isSafeUrl, Paper, SafeLink, StatusTag, TierTag } from "@/components/review/ui"
import { HardLink } from "@/components/site/HardLink"
import {
	hoursJustificationIn,
	technicalFeaturesIn,
	withHoursJustification,
	withTechnicalFeatures,
} from "@/lib/review-platform/justification"
import type { ReviewDetail, ReviewViewer, UnifiedField, UnifiedReviewDetail } from "@/lib/review-platform/types"

const FileViewer = lazy(() => import("@/components/review/FileViewer"))

/** Fabricate's T2 tabs: the record being sent, and the project itself to check it against without leaving the page. */
const TABS = Object.freeze([
	["record", "Unified record"],
	["submission", "Submission"],
	["files", "Files"],
	["journal", "Journal & hours"],
] as const)
type Tab = (typeof TABS)[number][0]

interface Layout {
	key: string
	rows?: number
	/** Which titled part of the form the field sits in; the justification has none and goes at the bottom. */
	section?: "maker" | "project"
	span?: number
}

/** The columns the unified database requires, laid out for checking. */
const REQUIRED: readonly Layout[] = Object.freeze([
	{ key: "firstName", section: "maker" },
	{ key: "lastName", section: "maker" },
	{ key: "email", section: "maker", span: 2 },
	{ key: "addressLine1", section: "maker", span: 2 },
	{ key: "addressLine2", section: "maker", span: 2 },
	{ key: "city", section: "maker" },
	{ key: "state", section: "maker" },
	{ key: "zip", section: "maker" },
	{ key: "country", section: "maker" },
	{ key: "codeUrl", section: "project", span: 2 },
	{ key: "playableUrl", section: "project", span: 2 },
	{ key: "overrideHoursSpent", section: "project" },
	{ key: "description", rows: 2, section: "project", span: 3 },
	{ key: "overrideHoursSpentJustification", rows: 4, span: 4 },
])

/** Sent to Unified as generated, but not shown: the birthday only matters as the age flag above the form. */
const HIDDEN = new Set(["birthday"])

/** The maker's age today from an HCA birthday (`YYYY-MM-DD`), or null when there is none to read. */
function ageFrom(birthday: string): number | null {
	const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(birthday.trim())
	if (!match) return null
	const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])]
	const now = new Date()
	const hadBirthday = now.getMonth() + 1 > m || (now.getMonth() + 1 === m && now.getDate() >= d)
	return now.getFullYear() - y - (hadBirthday ? 0 : 1)
}

const JUSTIFICATION_KEY = "overrideHoursSpentJustification"
/** The justification's height when expanded; collapsed, it takes its layout's `rows`. */
const EXPANDED_ROWS = 24

/** A column's label as the screen shows it: the base's name, without the `Optional - ` prefix that only matters to the pipeline. */
const labelOf = (field: UnifiedField): string => field.label.replace(/^Optional - /, "")

/**
 * T2: a website approval's Airtable fields, checked and corrected by an admin before it goes to the unified database. Fabricate's `Admin/UnifiedReviews/Show`, on Half Life's row.
 *
 * Every field starts at what Half Life writes on its own, or at an override an admin saved earlier; "reset" puts the generated value back. Saving writes the fields to the row; approving writes them and ticks `Automation - Submit to Unified YSWS`, then moves on to the next approval waiting.
 *
 * `check` is the unified database's duplicate lookup and `hours` the approval's journal and deflation summary, both streamed in by the page so a slow read does not hold up the form. `query` is the dashboard's filters as a search string ("" or "?reviewer=…"), kept on every link back into the queue.
 */
export function UnifiedReview({
	check,
	detail,
	hours,
	query,
	review,
	reviewViewer,
}: {
	check: ReactNode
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
			detail={detail}
			hours={hours}
			key={detail.id}
			query={query}
			review={review}
			reviewViewer={reviewViewer}
		/>
	)
}

/** A field the approving reviewer filled at T1. Without `onChange` it is read-only; with one it edits its paragraph of the justification in place. */
function reviewerNote(
	key: string,
	label: string,
	text: string,
	span: number,
	{ onChange, rows }: { onChange?(value: string): void; rows?: number } = {},
) {
	const id = `unified-t1-${key}`
	const props = {
		id,
		placeholder: "—",
		readOnly: !onChange,
		value: text,
		...(onChange ? { onChange: (e: { target: { value: string } }) => onChange(e.target.value) } : {}),
	}
	return (
		<div className={`field unified__span-${span}`} key={id}>
			<div className="unified__label">
				<label className="field__label" htmlFor={id}>
					{label}
				</label>
			</div>
			{rows ? (
				<textarea className="field__textarea" rows={rows} {...props} />
			) : (
				<input className="field__input" {...props} />
			)}
		</div>
	)
}

function UnifiedReviewInner({
	check,
	detail,
	hours,
	query,
	review,
	reviewViewer,
}: {
	check: ReactNode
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
					current[column.key] === serverShown[column.key] ? column.value : (current[column.key] ?? column.value),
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
	const laidOut = new Set([...REQUIRED.map(layout => layout.key), ...HIDDEN])
	const other: Layout[] = detail.fields.filter(column => !laidOut.has(column.key)).map(column => ({ key: column.key }))
	// A design's Playable URL is its repo, so the two are one field that writes both, unless an override already split them.
	const oneUrl = detail.kind === "design" && initial.codeUrl === initial.playableUrl
	const shown: readonly Layout[] = oneUrl
		? REQUIRED.filter(l => l.key !== "playableUrl").map(l => (l.key === "codeUrl" ? { ...l, span: 4 } : l))
		: REQUIRED
	const age = ageFrom(initial.birthday ?? "")
	const currentValue = (key: string): string => values[key] ?? ""
	const edited = (key: string): boolean => currentValue(key).trim() !== (byKey.get(key)?.generated ?? "").trim()
	const otherEdited = other.filter(layout => edited(layout.key)).length
	const dirty =
		detail.fields.some(column => currentValue(column.key) !== column.value)
		|| !sameList(screenshots, detail.screenshots)
	const sent = detail.sent !== null
	const outsideAge = age === null || age < 13 || age > 18
	const hasFlags = detail.kind === "build" || sent || outsideAge || detail.airtableProblem !== null

	function setField(key: string, value: string): void {
		const both = oneUrl && key === "codeUrl"
		setValues(current => ({ ...current, [key]: value, ...(both ? { playableUrl: value } : {}) }))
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
			setErrors([err instanceof Error ? err.message : "Couldn't save to Airtable"])
		} finally {
			setBusy(false)
		}
	}

	function fieldInput({ key, rows, span }: Layout) {
		const def = byKey.get(key)
		if (!def) return null
		const id = `unified-${key}`
		return (
			<div className={["field", span ? `unified__span-${span}` : ""].filter(Boolean).join(" ")} key={key}>
				<div className="unified__label">
					<label className="field__label" htmlFor={id}>
						{oneUrl && key === "codeUrl" ? "Code & Playable URL" : labelOf(def)}
					</label>
					<span>
						{edited(key) ? (
							<button className="unified__reset" onClick={() => setField(key, def.generated)} type="button">
								reset
							</button>
						) : null}
						{key === JUSTIFICATION_KEY ? (
							<>
								{edited(key) ? " · " : null}
								<button
									aria-expanded={expanded}
									className="unified__reset"
									onClick={() => setExpanded(open => !open)}
									type="button"
								>
									{expanded ? "collapse" : "expand"}
								</button>
							</>
						) : null}
					</span>
				</div>
				{rows ? (
					<textarea
						className="field__textarea"
						id={id}
						onChange={e => setField(key, e.target.value)}
						rows={key === JUSTIFICATION_KEY && expanded ? EXPANDED_ROWS : rows}
						value={currentValue(key)}
					/>
				) : (
					<input
						className="field__input"
						id={id}
						inputMode={key === "overrideHoursSpent" ? "decimal" : undefined}
						onChange={e => setField(key, e.target.value)}
						value={currentValue(key)}
					/>
				)}
			</div>
		)
	}

	const justification = currentValue(JUSTIFICATION_KEY)
	const reviewerNotes = [
		reviewerNote("technicalFeatures", "Technical features", technicalFeaturesIn(justification), 4, {
			onChange: value => setField(JUSTIFICATION_KEY, withTechnicalFeatures(justification, value)),
			rows: 3,
		}),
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
			<T2HandInTabs opened={opened} review={review} tab={tab} viewer={reviewViewer} />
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
