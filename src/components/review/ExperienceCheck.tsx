"use client"

import { type ReactNode, useEffect, useState } from "react"
import { request } from "@/components/review/api"
import { Paper, SafeLink, StatusTag } from "@/components/review/ui"
import type { ExperienceData, ExperienceItem, ExperienceCheck as Result } from "@/lib/experience-check"
import { DAY_MS } from "@/lib/time"

const LEVELS: { [_: string]: string } = {
	beginner: "Beginner",
	experienced: "Experienced",
	intermediate: "Intermediate",
	none: "No earlier hardware",
}

const TITLE = "Earlier hardware"

export type ExperienceResult = Result | { kind: "loading" }

/**
 * Claude's summary of the maker's earlier hardware work, asked for once the screen has loaded (see `/api/reviews/[id]/experience`), so the rest of the page, and every `router.refresh()` it runs, never waits on GitHub or Claude. Fetched once per screen and handed to each card that shows it, so showing it on two tabs doesn't ask twice.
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
				<p className="field__hint">Reading the maker&rsquo;s earlier work…</p>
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
					Couldn&rsquo;t check the maker&rsquo;s earlier work: {result.message}
				</p>
			</Paper>
		)
	const { check } = result
	const concerns = check.concerns ?? []
	const projects = check.projects ?? []
	const tools = check.tools ?? []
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
					<p className="check-headline">
						<StatusTag label={LEVELS[check.level] ?? check.level} status="draft" />{" "}
						{concerns.length > 0
							? `${concerns.length} possible earlier ${concerns.length === 1 ? "copy" : "copies"} of this design`
							: "No earlier copy of this design"}
					</p>
				) : null}
				{check.summary ? <p>{check.summary}</p> : null}
				{check.levelEvidence ? <p className="field__hint">{check.levelEvidence}</p> : null}
				{check.currentSince && Date.parse(check.startedOn) - Date.parse(check.currentSince) >= EARLY_DESIGN_MS ? (
					<p className="field__hint">
						This repo&rsquo;s design files were first committed on {check.currentSince}, before the project started on{" "}
						{check.startedOn}.
					</p>
				) : null}
			</div>
			{concerns.length > 0 || projects.length > 0 || tools.length > 0 ? (
				<div className="paper-stack paper-section" style={{ gap: "var(--space-1)" }}>
					{concerns.length > 0 ? (
						<ul className="notes-list">
							{concerns.map(c => (
								<li key={`${c.name}:${c.concern}`}>
									<StatusTag label="Look at" status="returned" />{" "}
									<ItemLink href={c.url}>{shortName(check, c.name)}</ItemLink>: {c.concern}
									{c.evidence ? <span className="field__hint"> · {c.evidence}</span> : null}
								</li>
							))}
						</ul>
					) : null}
					{projects.length > 0 ? <Projects check={check} items={projects.slice(0, SHOWN_PROJECTS)} /> : null}
					{projects.length > SHOWN_PROJECTS ? (
						<Fold label={`${projects.length - SHOWN_PROJECTS} more earlier projects`}>
							<Projects check={check} items={projects.slice(SHOWN_PROJECTS)} />
						</Fold>
					) : null}
					{tools.length > 0 ? <p className="field__hint">Tools: {tools.join(", ")}</p> : null}
				</div>
			) : null}
			{check.ysws.length > 0 || check.halfLife.length > 0 ? (
				<div className="paper-stack paper-section" style={{ gap: 0 }}>
					{check.ysws.length > 0 ? <OtherPrograms rows={check.ysws} /> : null}
					{check.halfLife.length > 0 ? <OtherProjects rows={check.halfLife} /> : null}
				</div>
			) : null}
		</Paper>
	)
}

const SHOWN_PROJECTS = 3

/** How long before the project started its design files have to have been committed for the card to say so. */
const EARLY_DESIGN_MS = 14 * DAY_MS

const shortName = (check: ExperienceData, name: string): string =>
	check.login && name.toLowerCase().startsWith(`${check.login.toLowerCase()}/`) ? (name.split("/")[1] ?? name) : name

const hoursText = (hours: number | null): string | null => (hours ? `${Math.round(hours * 10) / 10} h` : null)

/** A link out, to another review screen, or plain text when there is nowhere to go. */
function ItemLink({ children, href }: { children: ReactNode; href: string | null }) {
	if (href?.startsWith("/reviews/"))
		return (
			<a href={href} rel="noopener noreferrer" target="_blank">
				{children}
			</a>
		)
	return href ? <SafeLink href={href}>{children}</SafeLink> : children
}

function Fold({ children, label }: { children: ReactNode; label: string }) {
	return (
		<details className="check-fold">
			<summary>
				<span>{label}</span>
			</summary>
			{children}
		</details>
	)
}

function Projects({ check, items }: { check: ExperienceData; items: NonNullable<ExperienceData["projects"]> }) {
	return (
		<ul className="notes-list notes-list--bullets">
			{items.map(p => (
				<li key={`${p.source}:${p.url ?? p.name}`}>
					<ItemLink href={p.url}>{shortName(check, p.name)}</ItemLink>: {p.what}
					<span className="field__hint"> · {details(check, p)}</span>
				</li>
			))}
		</ul>
	)
}

function OtherPrograms({ rows }: { rows: ExperienceData["ysws"] }) {
	const names = [...new Set(rows.map(r => r.program))].join(", ")
	return (
		<Fold label={`${rows.length} approved in other Hack Club programs: ${names}`}>
			<ul className="notes-list notes-list--bullets">
				{rows.map(r => (
					<li key={`${r.program}:${r.url}:${r.approvedOn}`}>
						{r.program}
						{r.url ? (
							<>
								{": "}
								<SafeLink href={r.url}>{r.url.replace(/^https?:\/\/(www\.)?(github\.com\/)?/, "")}</SafeLink>
							</>
						) : null}
						<span className="field__hint">
							{" · "}
							{[r.approvedOn ? `approved ${monthRange(r.approvedOn, r.approvedOn)}` : null, hoursText(r.hours)]
								.filter(Boolean)
								.join(" · ")}
						</span>
					</li>
				))}
			</ul>
		</Fold>
	)
}

function OtherProjects({ rows }: { rows: ExperienceData["halfLife"] }) {
	return (
		<Fold label={`${rows.length} other Half Life ${rows.length === 1 ? "project" : "projects"}`}>
			<ul className="notes-list notes-list--bullets">
				{rows.map(p => (
					<li key={`${p.name}:${p.url}:${p.ships[0]?.on}`}>
						<ItemLink href={p.url}>{p.name}</ItemLink>
						{p.deleted ? " (deleted)" : ""}
						<span className="field__hint">
							{" · "}
							{p.ships
								.map(s => {
									const facts = [`${s.kind} ${s.status}`, s.tier ? `T${s.tier}` : null, hoursText(s.hours)]
									return `${facts.filter(Boolean).join(" ")} (${monthRange(s.on, s.on)})`
								})
								.join(" · ")}
						</span>
					</li>
				))}
			</ul>
		</Fold>
	)
}

function meta(check: ExperienceData): ReactNode {
	if (!check.login) return null
	return (
		<>
			<SafeLink href={`https://github.com/${check.login}`}>{check.login}</SafeLink>
			{check.loginSource === "committer" ? " (top committer)" : ""} · {check.repos.length} of {check.repoCount} repos
			look like hardware
			{check.links.map(l => (
				<span key={l.url}>
					{" · "}
					<SafeLink href={l.url}>{l.label}</SafeLink>
				</span>
			))}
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

/** What an earlier project's line says after its description: its files, where it was approved, and when it was made. */
function details(check: ExperienceData, item: ExperienceItem): string {
	const repo = item.source === "github" ? check.repos.find(r => r.fullName === item.name) : undefined
	const from = repo ? (repo.hardwareSince ?? repo.createdAt) : item.on
	return [
		...(repo?.files.map(([label, count]) => `${count} ${label}`) ?? []),
		item.source === "halflife" ? "Half Life" : item.program,
		hoursText(item.hours),
		from ? monthRange(from, repo?.pushedAt ?? from) : null,
		from && from >= check.startedOn ? "after the project started" : null,
	]
		.filter(Boolean)
		.join(" · ")
}
