"use client"

import type { Dispatch, SetStateAction } from "react"
import { Chip, OptionRow } from "@/components/platform/ui"
import { type PrinterGoal, submitFloorFor } from "@/lib/config/printers"
import { WARMUP_WEEK_ID } from "@/lib/config/program"
import { TIERS } from "@/lib/curriculum"
import { cx } from "@/lib/cx"
import { fmtHours } from "@/lib/projects"
import type { Project } from "@/lib/types"

/** The tier list in the details form: what each tier asks in hours and pays in parts, and how far the hours have got. */
export function DetailsTierPicker({
	goal,
	hours,
	pacingToPrinter,
	project,
	readyToSubmit,
	setTier,
	takingStarter,
	tier,
	tierEditable,
}: {
	goal: PrinterGoal
	hours: number
	pacingToPrinter: boolean
	project: Project
	readyToSubmit: boolean
	setTier: Dispatch<SetStateAction<1 | 2 | 3>>
	takingStarter: boolean
	tier: 1 | 2 | 3
	tierEditable: boolean
}) {
	return (
		<fieldset className="grid gap-2.5">
			<legend className="label mb-1.5 text-violet-deep">Tier</legend>
			{tierEditable ? (
				<>
					<p className="text-[0.82rem] leading-snug text-navy-soft">
						Bigger tiers fund bigger builds, and ask for more design time before you submit. The hours next to each tier
						are the <span className="font-bold text-navy">minimum</span> a week needs before you can submit, not a cap,
						and not a suggestion. You have <span className="font-bold text-navy tabular-nums">{fmtHours(hours)}</span>{" "}
						{project.weekId === WARMUP_WEEK_ID ? "on this project." : `in week ${project.weekId}.`}
					</p>
					{TIERS.map(t => {
						const floor = submitFloorFor(t.fundingHours)
						const short = Math.max(0, floor - hours)
						return (
							<OptionRow key={t.id} onClick={() => setTier(t.id)} selected={tier === t.id}>
								<span className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
									<span className="text-[0.98rem] font-extrabold text-navy">Tier {t.id}</span>
									<span className="hand text-[0.86rem] text-teal-ink">${t.grantUsd} for parts</span>
									<span className="hand text-[0.82rem] text-navy-soft">· {fmtHours(floor)} to submit</span>
									<span
										className={cx("hand text-[0.8rem] tabular-nums", short > 0 ? "text-coral-deep" : "text-teal-ink")}
									>
										{short > 0 ? `${fmtHours(short)} to go` : "ready to submit"}
									</span>
								</span>
							</OptionRow>
						)
					})}
					<p className="text-[0.82rem] leading-snug text-navy-soft">
						If a reviewer approves fewer hours than your tier&rsquo;s funded block, your tier – and its grant – steps
						down to what those hours earn.
					</p>
					{pacingToPrinter && (
						<p className="text-[0.82rem] leading-snug text-navy-soft">
							{readyToSubmit ? (
								<>
									Congrats, you have the hours for this tier&apos;s funding! Any more work on it earns{" "}
									<strong className="rounded bg-gold-pale px-1 text-gold-ink">5 coins</strong> per hour, as long as the
									time doesn&apos;t get deflated.
								</>
							) : (
								<>
									Every hour past your tier&apos;s parts-funding earns{" "}
									<strong className="rounded bg-gold-pale px-1 text-gold-ink">5 coins</strong>, which you can spend on
									your {goal.name} or anything else. If you change your goal later, this doesn&apos;t affect what you
									earn.
								</>
							)}
						</p>
					)}
				</>
			) : (
				<p className="flex flex-wrap items-center gap-2 text-[0.82rem] text-navy-soft">
					<Chip tone="violet">Tier {project.tier}</Chip>
					<span className="hand">
						{takingStarter
							? "starter projects are fixed to tier 1."
							: project.weekId === WARMUP_WEEK_ID
								? "the project is approved, so the tier is final."
								: `week ${project.weekId} is approved, so the tier is final.`}
					</span>
				</p>
			)}
		</fieldset>
	)
}
