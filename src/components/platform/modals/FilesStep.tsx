"use client"

import Link from "next/link"
import { checklistStepsFor } from "@/lib/review-checklist"
import { MakerChecklist } from "./MakerChecklist"
import { ModalTitle } from "./Modal"
import { RepoChecks } from "./RepoChecks"
import { SketchCheckbox } from "./submit-parts"
import type { SubmitSheet } from "./submit-sheet"

/** Step one: the repo's files, what reviewers check beyond their presence, and the one waiver the Displays week allows. */
export function FilesStep({ sheet }: { sheet: SubmitSheet }) {
	const { firmwareMissing, isBuild, noMicrocontroller, project, setNoMicrocontroller, setRepoResult, week } = sheet
	const steps = checklistStepsFor(week.theme, isBuild ? "build" : "design", false)
	return (
		<div>
			<ModalTitle
				sub={
					isBuild ? (
						<>
							Reviewers watch the demo first and read everything else second. Get the video right.{" "}
							<Link
								className="whitespace-nowrap underline decoration-dashed underline-offset-4 hover:text-navy"
								href="/docs/submitting-builds"
								onClick={() => sheet.closeSheet()}
							>
								Read how to submit a build
							</Link>
						</>
					) : (
						<>
							Source files, not exports. A PDF of a schematic is not a schematic.{" "}
							<Link
								className="whitespace-nowrap underline decoration-dashed underline-offset-4 hover:text-navy"
								href="/docs/submitting"
								onClick={() => sheet.closeSheet()}
							>
								Read how to submit a design
							</Link>
						</>
					)
				}
			>
				Check all files are included
			</ModalTitle>
			{project && (
				<RepoChecks
					onResult={setRepoResult}
					phase={isBuild ? "BUILD" : "DESIGN"}
					project={project}
					waivedFirmware={firmwareMissing && noMicrocontroller}
				/>
			)}
			<MakerChecklist steps={steps} />
			{/* The Displays week asks for firmware because most display projects drive one from a microcontroller. Some do not, and have no firmware to give: the box is the maker's confirmation, and it takes only that check off the gate. */}
			{firmwareMissing && (
				<SketchCheckbox
					checked={noMicrocontroller}
					description="There is no firmware to include. Tick this to hand the week in without it; a reviewer will see what drives the display instead."
					onChange={() => setNoMicrocontroller(value => !value)}
					title="My project has no microcontroller"
				/>
			)}
		</div>
	)
}
