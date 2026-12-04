"use client"

import { type ReactNode, useCallback } from "react"
import { useStoredValue, writeStored } from "@/lib/browser-state"
import { type RepoFileKind, THEME_REPO_REQUIREMENTS } from "@/lib/config/repo-checks"
import type { Theme } from "@/lib/enums"
import type { ReviewDetail } from "@/lib/review-platform/types"

export type ReviewStepKey = "readme" | "bom" | "pcb" | "cad" | "firmware" | "time"

export interface ReviewStep {
	key: ReviewStepKey
	label: string
	needs: ReactNode
}

/** The file viewer's pinned groups each step jumps to, the first that has a file winning. Time opens the journal instead. */
export const STEP_FILES: { [_ in Exclude<ReviewStepKey, "time">]: string[] } = Object.freeze({
	bom: ["Parts list", "Readme"],
	cad: ["3D"],
	firmware: ["Firmware"],
	pcb: ["PCB", "Gerbers", "Readme"],
	readme: ["Readme"],
})

const STEP_KINDS: { [_ in "pcb" | "cad" | "firmware"]: readonly RepoFileKind[] } = {
	cad: ["cadSource", "cadModel"],
	firmware: ["firmware"],
	pcb: ["pcbSource", "pcbFab", "logicSchematic"],
}

function Week({ required }: { required: boolean }) {
	return <p>{required ? "Required this week." : "Recommended this week, so missing it isn't a reason to return."}</p>
}

/**
 * Fabricate's review checklist, on Half Life's rules: what a reviewer checks before deciding, each step jumping to where it is looked at.
 *
 * Fabricate asks every ship for the same files. A Half Life week names its own (`THEME_REPO_REQUIREMENTS`), so the PCB, CAD and firmware steps are only shown for a week that asks for them, saying whether it requires or only recommends them. The BOM step is left out when the maker declined funding, since there is no grant to check it against. A build is checked on the README and the journal alone; its files were checked at design. An offline pack saved before the theme was sent shows every step.
 */
export function reviewSteps(detail: ReviewDetail): ReviewStep[] {
	const { project, ship } = detail
	const design = ship.kind === "design"
	const theme: Theme | undefined = project.themeKey
	const rules = theme === undefined ? null : THEME_REPO_REQUIREMENTS[theme]
	const asked = (kinds: readonly RepoFileKind[]): { required: boolean } | null => {
		if (rules === null) return { required: false }
		if (kinds.some(kind => rules.required.includes(kind))) return { required: true }
		if (kinds.some(kind => rules.recommended.includes(kind))) return { required: false }
		return null
	}
	const steps: ReviewStep[] = [
		{
			key: "readme",
			label: "README",
			needs: (
				<ul>
					<li>At least one photo or render of the project as a whole</li>
					<li>What the project is, and how it works</li>
					<li>It can be AI written, but can&rsquo;t describe features that don&rsquo;t exist</li>
				</ul>
			),
		},
	]
	if (!design) return [...steps, timeStep]

	const bom = rules === null || rules.required.includes("bom") || rules.bomTable !== undefined
	if (bom && !ship.fundingDeclined)
		steps.push({
			key: "bom",
			label: "BOM",
			needs: (
				<>
					<p>A bom*.csv or a README table the grant can be checked against, with:</p>
					<ul>
						<li>Each part, named specifically</li>
						<li>Quantity</li>
						<li>Price and a link for every part the grant pays for</li>
					</ul>
					<p>Printing at home, at school or by a friend is fine, and $0 for parts they already have.</p>
				</>
			),
		})

	const pcb = asked(STEP_KINDS.pcb)
	if (pcb) {
		const board = rules === null || [...rules.required, ...rules.recommended].includes("pcbSource")
		steps.push({
			key: "pcb",
			label: board ? "PCB" : "Schematic",
			needs: (
				<>
					<Week required={pcb.required} />
					<ul>
						{board ? (
							<>
								<li>KiCad: the .kicad_pro, .kicad_sch and .kicad_pcb</li>
								<li>
									EasyEDA: the .json or .epro export. Check the file viewer shows both the schematic and the board; some
									files hold both, with a button to switch
								</li>
								<li>Gerbers, or a zip of them, are recommended alongside</li>
							</>
						) : (
							<li>A schematic: KiCad, Logisim (.circ), Digital (.dig) or an exported EasyEDA file</li>
						)}
						<li>
							No board but electronics: a wiring diagram, schematic or pin table showing how every part connects, unless
							it&rsquo;s a single all-in-one board
						</li>
					</ul>
				</>
			),
		})
	}

	const cad = asked(STEP_KINDS.cad)
	if (cad)
		steps.push({
			key: "cad",
			label: "CAD",
			needs: (
				<>
					<Week required={cad.required} />
					<ul>
						<li>
							An editable source from Fusion, Onshape, FreeCAD or SolidWorks (.step, .f3d, .fcstd, .sldprt…), showing
							the whole thing assembled as it would be in real life
						</li>
						<li>Tinkercad, OpenSCAD, Blender and STL-only don&rsquo;t count as the source</li>
						<li>Printable models (.stl, .3mf) are recommended alongside</li>
					</ul>
				</>
			),
		})

	const firmware = asked(STEP_KINDS.firmware)
	if (firmware)
		steps.push({
			key: "firmware",
			label: "Firmware",
			needs: (
				<>
					<Week required={firmware.required} />
					<ul>
						<li>Source code (not only a compiled image) that does what the README says the project does</li>
						<li>Look inside zips too: firmware is sometimes only there</li>
					</ul>
				</>
			),
		})

	return [...steps, timeStep]
}

const timeStep: ReviewStep = {
	key: "time",
	label: "Time",
	needs: <p>The journal shows the work behind the hours claimed. Deflate anything it doesn&rsquo;t.</p>,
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
