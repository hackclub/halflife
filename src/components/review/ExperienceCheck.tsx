"use client"

import { type ReactNode, useEffect, useState } from "react"
import { request } from "@/components/review/api"
import { Paper, SafeLink, StatusTag } from "@/components/review/ui"
import type { ExperienceData, ExperienceCheck as Result } from "@/lib/experience-check"

const LEVELS: { [_: string]: string } = {
	beginner: "Beginner",
	experienced: "Experienced",
	intermediate: "Intermediate",
	none: "No earlier hardware",
}

const TITLE = "Earlier hardware on GitHub"

export type ExperienceResult = Result | { kind: "loading" }

/**
 * Claude's summary of the maker's earlier hardware work on GitHub, asked for once the screen has loaded (see `/api/reviews/[id]/experience`), so the rest of the page, and every `router.refresh()` it runs, never waits on GitHub or Claude. Fetched once per screen and handed to each card that shows it, so showing it on two tabs doesn't ask twice.
 */
export function useExperienceCheck(shipId: string, enabled: boolean): ExperienceResult {
	const [result, setResult] = useState<ExperienceResult>({ kind: "loading" })
	useEffect(() => {
		if (!enabled) return
		let live = true
		async function load(): Promise<void> {
			let next: Result
			try {
				next = await request<Result>(`/api/reviews/${encodeURIComponent(shipId)}/experience`, { method: "GET" })
			} catch (err) {
				next = { kind: "error", message: err instanceof Error ? err.message : "Something went wrong." }
			}
			if (live) setResult(next)
		}
		void load()
		return () => {
			live = false
		}
	}, [enabled, shipId])
	return result
}

/** Fabricate's `ExperienceCheckCard`. Evidence for the reviewer, never a decision. */
export function ExperienceCheck({ result }: { result: ExperienceResult }) {
	if (result.kind === "loading")
		return (
			<Paper title={TITLE}>
				<p className="field__hint">Reading the maker&rsquo;s GitHub…</p>
			</Paper>
		)
	if (result.kind === "off")
		return (
			<Paper title={TITLE}>
				<p className="field__hint">Experience check is off. Set CLAUDE_PROXY_URL or ANTHROPIC_API_KEY to turn it on.</p>
			</Paper>
		)
	if (result.kind === "no-repo")
		return (
			<Paper title={TITLE}>
				<p className="field__hint">This project has no GitHub repo, so there&rsquo;s no account to read.</p>
			</Paper>
		)
	if (result.kind === "error")
		return (
			<Paper title={TITLE}>
				<p className="field__error" role="alert">
					Couldn&rsquo;t check the maker&rsquo;s GitHub: {result.message}
				</p>
			</Paper>
		)
	const { check } = result
	const shortName = (name: string): string =>
		check.login && name.toLowerCase().startsWith(`${check.login.toLowerCase()}/`) ? (name.split("/")[1] ?? name) : name
	return (
		<Paper meta={meta(check)} title={TITLE}>
			<div className="paper-stack paper-section" style={{ gap: "var(--space-1)" }}>
				{check.skipped === "no_account" ? (
					<p className="field__hint">The repo belongs to an organisation and has no personal account to read.</p>
				) : null}
				{check.skipped === "no_hardware" ? (
					<p className="field__hint">None of the {check.repoCount} other repos looks like hardware.</p>
				) : null}
				{check.level ? (
					<p>
						<StatusTag label={LEVELS[check.level] ?? check.level} status="draft" />
						{check.levelEvidence ? <span className="field__hint"> {check.levelEvidence}</span> : null}
					</p>
				) : null}
				{check.summary ? <p>{check.summary}</p> : null}
			</div>
			{check.concerns?.length || check.projects?.length || check.tools?.length ? (
				<div className="paper-stack paper-section" style={{ gap: "var(--space-1)" }}>
					{check.concerns?.length ? (
						<ul className="notes-list">
							{check.concerns.map(c => (
								<li key={`${c.repo}:${c.concern}`}>
									<StatusTag label="Look at" status="returned" /> <SafeLink href={c.url}>{shortName(c.repo)}</SafeLink>:{" "}
									{c.concern}
									{c.evidence ? <span className="field__hint"> · {c.evidence}</span> : null}
								</li>
							))}
						</ul>
					) : null}
					{check.projects?.length ? (
						<ul className="notes-list notes-list--bullets">
							{check.projects.map(p => (
								<li key={p.repo}>
									<SafeLink href={p.url}>{shortName(p.repo)}</SafeLink>: {p.what}
									{details(check, p.repo)}
								</li>
							))}
						</ul>
					) : null}
					{check.tools?.length ? <p className="field__hint">Tools: {check.tools.join(", ")}</p> : null}
				</div>
			) : null}
		</Paper>
	)
}

function meta(check: ExperienceData): ReactNode {
	if (!check.login) return null
	return (
		<>
			<SafeLink href={`https://github.com/${check.login}`}>{check.login}</SafeLink>
			{check.loginSource === "committer" ? " (top committer)" : ""} · {check.repos.length} of {check.repoCount} repos
			look like hardware
		</>
	)
}

const MONTH = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" })
const year = (d: Date): number => d.getUTCFullYear()

/** "Mar 2025", "Mar–Jun 2025" or "Nov 2024–Feb 2025": when a repo was made and last pushed to, to the month. */
function monthRange(from: string, to: string): string {
	const [a, b] = [new Date(from), new Date(to)]
	if (year(a) !== year(b)) return `${MONTH.format(a)} ${year(a)}–${MONTH.format(b)} ${year(b)}`
	if (a.getUTCMonth() === b.getUTCMonth()) return `${MONTH.format(a)} ${year(a)}`
	return `${MONTH.format(a)}–${MONTH.format(b)} ${year(b)}`
}

function details(check: ExperienceData, name: string): ReactNode {
	const repo = check.repos.find(r => r.fullName === name)
	if (!repo) return null
	const after = check.startedOn !== undefined && repo.createdAt >= check.startedOn
	return (
		<span className="field__hint">
			{" · "}
			{[...repo.files.map(([label, count]) => `${count} ${label}`), monthRange(repo.createdAt, repo.pushedAt)].join(
				" · ",
			)}
			{after ? " · after the project started" : ""}
		</span>
	)
}
