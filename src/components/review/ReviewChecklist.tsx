"use client"

import { type ReactNode, useCallback } from "react"
import { useStoredValue, writeStored } from "@/lib/browser-state"
import { type ChecklistStepData, checklistStepsFor, type ReviewStepKey } from "@/lib/review-checklist"
import type { ReviewDetail } from "@/lib/review-platform/types"

export type { ReviewStepKey } from "@/lib/review-checklist"

export interface ReviewStep {
	key: ReviewStepKey
	label: string
	needs: ReactNode
}

/** The file viewer's pinned groups each step jumps to, the first that has a file winning. Time opens the journal and the demo the submission tab instead. */
export const STEP_FILES: { [_ in Exclude<ReviewStepKey, "demo" | "time">]: string[] } = Object.freeze({
	bom: ["Parts list", "Readme"],
	cad: ["3D"],
	firmware: ["Firmware"],
	pcb: ["PCB", "Gerbers", "Readme"],
	readme: ["Readme"],
})

/** One step's needs as the tooltip always had them: the required/recommended line first, then its paragraphs and bullets in order. */
function needsNode(step: ChecklistStepData): ReactNode {
	return (
		<>
			{step.required !== null && (
				<p>
					{step.required ? "Required this week." : "Recommended this week, so missing it isn’t a reason to return."}
				</p>
			)}
			{step.sections.map((section, index) =>
				section.kind === "para" ? (
					<p key={index}>{section.text}</p>
				) : (
					<ul key={index}>
						{section.items.map(item => (
							<li key={item}>{item}</li>
						))}
					</ul>
				),
			)}
		</>
	)
}

/**
 * Fabricate's review checklist, on Half Life's rules: what a reviewer checks before deciding, each step jumping to where it is looked at.
 *
 * The steps themselves are shared plain data (`lib/review-checklist`), the same ones the submit sheet shows the maker – a Half Life week names its own file requirements, so the PCB, CAD and firmware steps appear only for a week that asks for them. A build is checked on what /docs/submitting-builds asks for – the demo video or failure write-up, and the build's journal – with the README only as the yardstick for the demo; its files were checked at design. An offline pack saved before the theme was sent shows every step.
 */
export function reviewSteps(detail: ReviewDetail): ReviewStep[] {
	const { project, ship } = detail
	const writeup = Boolean(ship.failureWhatBroke || ship.failureHowToFix || (!ship.demoVideoUrl && ship.notes))
	return checklistStepsFor(project.themeKey, ship.kind === "design" ? "design" : "build", writeup).map(step => ({
		key: step.key,
		label: step.label,
		needs: needsNode(step),
	}))
}

/** The steps ticked off on this ship, kept in the browser per ship. */
export function useReviewChecklist(shipId: string): { done: ReviewStepKey[]; toggle(step: ReviewStepKey): void } {
	const key = `halflife:review-checklist:${shipId}`
	const stored = useStoredValue(key)
	const done = parseDone(stored)

	const toggle = useCallback(
		(step: ReviewStepKey) => {
			const current = parseDone(stored)
			const next = current.includes(step) ? current.filter(s => s !== step) : [...current, step]
			writeStored(key, next.length > 0 ? JSON.stringify(next) : null)
		},
		[key, stored],
	)

	return { done, toggle }
}

function parseDone(stored: string | null): ReviewStepKey[] {
	if (stored === null) return []
	try {
		const parsed: unknown = JSON.parse(stored)
		return Array.isArray(parsed) ? parsed.filter((s): s is ReviewStepKey => typeof s === "string") : []
	} catch {
		return []
	}
}

/** Fabricate's checklist strip under the review tabs: tick each step off, jump to it, and hover the "?" for what it needs. */
export function ReviewChecklist({
	done,
	onGo,
	onHide,
	onToggle,
	steps,
}: {
	done: ReviewStepKey[]
	onGo(step: ReviewStepKey): void
	onHide(): void
	onToggle(step: ReviewStepKey): void
	steps: ReviewStep[]
}) {
	return (
		<div className="review-steps">
			<span className="review-steps__count">
				Checklist {steps.filter(s => done.includes(s.key)).length}/{steps.length}
			</span>
			<ol className="review-steps__list">
				{steps.map(s => (
					<li className={done.includes(s.key) ? "review-steps__step is-done" : "review-steps__step"} key={s.key}>
						<input
							aria-label={`${s.label} checked`}
							checked={done.includes(s.key)}
							onChange={() => onToggle(s.key)}
							type="checkbox"
						/>
						<button className="review-steps__go" onClick={() => onGo(s.key)} type="button">
							{s.label}
						</button>
						{/* biome-ignore lint/a11y/noNoninteractiveTabindex: focusable so keyboard users can open the tooltip, as in Fabricate */}
						<span aria-describedby={`review-step-${s.key}`} className="review-steps__tip" tabIndex={0}>
							?
							<span className="review-steps__pop" id={`review-step-${s.key}`} role="tooltip">
								{s.needs}
							</span>
						</span>
					</li>
				))}
			</ol>
			<button className="review-files__tool review-steps__hide" onClick={onHide} type="button">
				Hide
			</button>
		</div>
	)
}
