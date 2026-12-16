"use client"

import type { ReactNode } from "react"
import { IconCamera, IconCheck, IconFilm, IconPencil, IconWarning } from "@/components/platform/icons"
import { ReelCapture } from "@/components/platform/reels/ReelCapture"
import { Chip, Field, inputClass, OptionRow } from "@/components/platform/ui"
import { BUILD_WRITEUP_SECTION_MIN_CHARS } from "@/lib/config/program"
import { cx } from "@/lib/cx"
import { formatUsd } from "@/lib/money"
import { ModalTitle } from "./Modal"
import { SubmissionReelPicker } from "./SubmissionReelPicker"
import { SubmissionAcknowledgements, SubmitNotice } from "./submit-parts"
import type { SubmitSheet } from "./submit-sheet"

/** One required failure write-up box: the field, and the character count that turns teal once it is long enough. */
function FailureField({
	hint,
	id,
	label,
	onChange,
	placeholder,
	ready,
	value,
}: {
	hint: string
	id: string
	label: string
	onChange(value: string): void
	placeholder: string
	ready: boolean
	value: string
}): ReactNode {
	return (
		<div>
			<Field hint={hint} id={id} label={label}>
				<textarea
					aria-required
					className={cx(inputClass, "resize-none")}
					id={id}
					maxLength={4000}
					onChange={e => onChange(e.target.value)}
					placeholder={placeholder}
					rows={6}
					value={value}
				/>
			</Field>
			<p
				className={cx(
					"hand mt-1.5 text-right text-[0.76rem] tabular-nums",
					ready ? "text-teal-ink" : "text-coral-deep",
				)}
			>
				Required · {value.trim().length} / {BUILD_WRITEUP_SECTION_MIN_CHARS} characters
			</p>
		</div>
	)
}

/** The closing step: the reel that says what was made, and the acknowledgements that go with handing it in. */
export function ReelStep({ sheet }: { sheet: SubmitSheet }) {
	const {
		acknowledgedAll,
		acknowledgedLimit,
		acknowledgedNoMore,
		bomTotal,
		changesSinceLast,
		clip,
		closingPostId,
		extraNotes,
		failureHowToFix,
		failureWhatBroke,
		isBuild,
		reelCheckpointId,
		resubmitting,
		reuseClosingReel,
		setAcknowledgedAll,
		setAcknowledgedLimit,
		setAcknowledgedNoMore,
		setChangesSinceLast,
		setClip,
		setClipUrl,
		setClosingPostId,
		setExtraNotes,
		setFailureHowToFix,
		setFailureWhatBroke,
		setWorks,
		tier,
		works,
	} = sheet
	const whatBrokeReady = failureWhatBroke.trim().length >= BUILD_WRITEUP_SECTION_MIN_CHARS
	const howToFixReady = failureHowToFix.trim().length >= BUILD_WRITEUP_SECTION_MIN_CHARS
	const writeupReady = whatBrokeReady && howToFixReady
	const demoReady = isBuild && works === "no" ? writeupReady : Boolean(clip)
	return (
		<div>
			<ModalTitle
				sub={
					isBuild
						? works === "no"
							? `No working video yet? Both boxes below are required – at least ${BUILD_WRITEUP_SECTION_MIN_CHARS} characters each on what broke and how you would fix it.`
							: "Thirty to sixty seconds of the project working, with your voice or captions explaining what it does."
						: "One last reel walking through the finished design. Thirty seconds is plenty – a clip you already filmed works, with voice or captions."
				}
			>
				{isBuild ? (works === "no" ? "Say what is not working" : "Show it working") : "Final submission reel"}
			</ModalTitle>

			{isBuild && (
				<div className="mb-6">
					<p className="label mb-2 text-magenta">Does it work?</p>
					<div className="grid gap-2.5 sm:grid-cols-2">
						<OptionRow onClick={() => setWorks("yes")} selected={works === "yes"}>
							<span className="text-[0.95rem] font-bold text-navy">Yes, it does the thing</span>
						</OptionRow>
						<OptionRow onClick={() => setWorks("no")} selected={works === "no"}>
							<span className="text-[0.95rem] font-bold text-navy">Not yet</span>
						</OptionRow>
					</div>
				</div>
			)}

			{!(isBuild && works === "no") && (
				<>
					<div className="grid gap-2">
						<p className="label flex items-center gap-2 text-navy-soft">
							<IconCamera className="text-base" /> {isBuild ? "Your demo video" : "Your closing reel"}
						</p>
						<p className="text-[0.88rem] leading-snug text-navy-soft">
							{isBuild
								? "Film the thing working – now, from your gallery, or on your phone – and talk over it or caption it."
								: "Pan across the schematic, the layout, and the render. A clip you already filmed is fine too."}
						</p>
						<ReelCapture
							objectKey={clip}
							onCaptured={(key, url) => {
								setClip(key)
								setClipUrl(url ?? null)
								setClosingPostId(null)
							}}
						/>
					</div>

					<SubmissionReelPicker
						checkpointKey={reelCheckpointId}
						onSelect={reuseClosingReel}
						selectedId={closingPostId}
					/>
				</>
			)}

			{isBuild && works === "no" && (
				<div className="grid gap-5">
					{/* The write-up stands in for the demo video, so it is stated as required before either box, and each box repeats it: a reviewer can only pass a failure they can judge. */}
					{!writeupReady && (
						<SubmitNotice
							icon={<IconWarning className="mt-0.5 shrink-0 text-xl text-coral-deep" />}
							title={`Both boxes are required – at least ${BUILD_WRITEUP_SECTION_MIN_CHARS} characters each.`}
						>
							Reviewers pass honest failures and fail silent ones. With no video to watch, this write-up is the
							evidence: say what broke, what you tried, and exactly how you would fix it.
						</SubmitNotice>
					)}
					<FailureField
						hint={`Required – at least ${BUILD_WRITEUP_SECTION_MIN_CHARS} characters. Say what happens, what you expected instead, and what you tried before concluding it is broken.`}
						id="failure-what-broke"
						label="What broke (required)"
						onChange={setFailureWhatBroke}
						placeholder="The display initialises but stays blank every time, even on the demo sketch. A second board does the same, so it is not a dead panel. I checked continuity from the reset line to the RP2040 and found it floating, and the logic analyser shows the reset never leaves the low state."
						ready={whatBrokeReady}
						value={failureWhatBroke}
					/>
					<FailureField
						hint={`Required – at least ${BUILD_WRITEUP_SECTION_MIN_CHARS} characters. Say the change you would make, why it addresses the cause, and how you would check that it worked.`}
						id="failure-how-to-fix"
						label="How I would fix it (required)"
						onChange={setFailureHowToFix}
						placeholder="Tie the reset pin through a 10k pull-up to 3V3 so it cannot float, and bodge the same fix onto the current board with a jumper wire to prove it before the next revision. Then rerun the demo sketch, confirm the display clears and shows the test pattern, and note the change in the README."
						ready={howToFixReady}
						value={failureHowToFix}
					/>
				</div>
			)}

			{/* What the reviewer reads first, beside the work. A resubmission says what changed since the review that returned it, as Fabricate asks; the notes are optional on any hand-in. */}
			<div className="mt-6 grid gap-4">
				{resubmitting && (
					<Field
						hint="Go through the reviewer's feedback and say how you addressed each point. Reviewers read this first."
						id="changes-since-last"
						label="What did you change since the last submission?"
					>
						<textarea
							className={cx(inputClass, "resize-none")}
							id="changes-since-last"
							maxLength={4000}
							onChange={e => setChangesSinceLast(e.target.value)}
							placeholder="Added the cart screenshots for both vendors, moved the decoupling caps next to the RP2040, and pushed the KiCad project files the reviewer couldn't find."
							rows={4}
							value={changesSinceLast}
						/>
					</Field>
				)}
				<Field
					hint="Optional. Anything the reviewer should know that isn't already in the project or reels."
					id="extra-notes"
					label="Extra notes about your project"
				>
					<textarea
						className={cx(inputClass, "resize-none")}
						id="extra-notes"
						maxLength={4000}
						onChange={e => setExtraNotes(e.target.value)}
						placeholder="The enclosure is in a separate folder because it's printed in two parts. Hackatime missed my first evening, so that session is journaled by hand."
						rows={3}
						value={extraNotes}
					/>
				</Field>
			</div>

			<div className="mt-6 flex flex-wrap items-center gap-2.5">
				<Chip tone="teal">
					<IconCheck className="text-[0.9rem]" /> Files attached
				</Chip>
				{!isBuild && (
					<Chip tone="teal">
						<IconCheck className="text-[0.9rem]" /> BOM {formatUsd(bomTotal)} · tier {tier}
					</Chip>
				)}
				<Chip tone={demoReady ? "teal" : "muted"}>
					{demoReady ? (
						<IconCheck className="text-[0.9rem]" />
					) : isBuild && works === "no" ? (
						<IconPencil className="text-[0.9rem]" />
					) : (
						<IconFilm className="text-[0.9rem]" />
					)}{" "}
					{isBuild && works === "no"
						? writeupReady
							? "Write-up ready"
							: "Write-up incomplete"
						: clip
							? "Video attached"
							: "Video missing"}
				</Chip>
			</div>

			<SubmissionAcknowledgements
				acknowledgedAll={acknowledgedAll}
				acknowledgedLimit={acknowledgedLimit}
				acknowledgedNoMore={acknowledgedNoMore}
				resubmitting={resubmitting}
				setAcknowledgedAll={setAcknowledgedAll}
				setAcknowledgedLimit={setAcknowledgedLimit}
				setAcknowledgedNoMore={setAcknowledgedNoMore}
			/>
		</div>
	)
}
