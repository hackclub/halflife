"use client"

import { IconCheck } from "@/components/platform/icons"
import { cx } from "@/lib/cx"
import { ModalTitle } from "./Modal"
import { RepoChecks } from "./RepoChecks"
import type { SubmitSheet } from "./submit-sheet"

/** Step one: the repo's files, and the one waiver the Displays week allows. */
export function FilesStep({ sheet }: { sheet: SubmitSheet }) {
	const { firmwareMissing, isBuild, noMicrocontroller, project, setNoMicrocontroller, setRepoResult } = sheet
	return (
		<div>
			<ModalTitle
				sub={
					isBuild
						? "Reviewers watch the demo first and read everything else second. Get the video right."
						: "Source files, not exports. A PDF of a schematic is not a schematic."
				}
			>
				Check all files are included
			</ModalTitle>
			{project && (
				<RepoChecks onResult={setRepoResult} project={project} waivedFirmware={firmwareMissing && noMicrocontroller} />
			)}
			{/* The Displays week asks for firmware because most display projects drive one from a microcontroller. Some do not, and have no firmware to give: the box is the maker's confirmation, and it takes only that check off the gate. */}
			{firmwareMissing && (
				<label
					className={cx(
						"sketch mt-4 flex w-full cursor-pointer items-start gap-3 rounded-2xl px-4 py-3.5 text-left transition-colors has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-violet has-[input:focus-visible]:ring-offset-2",
						noMicrocontroller ? "bg-violet-pale" : "bg-white hover:bg-black/[.03]",
					)}
					style={{
						"--sk-color": noMicrocontroller ? "var(--color-violet)" : "var(--color-line)",
						"--sk-radius": "16px",
					}}
				>
					<input
						checked={noMicrocontroller}
						className="sr-only"
						onChange={() => setNoMicrocontroller(value => !value)}
						type="checkbox"
					/>
					<span
						aria-hidden="true"
						className={cx(
							"mt-[3px] grid size-[18px] shrink-0 place-items-center rounded-[6px] border-2 transition-colors",
							noMicrocontroller ? "border-transparent bg-violet" : "border-line-strong",
						)}
					>
						{noMicrocontroller && <IconCheck className="text-sm text-white" />}
					</span>
					<span className="min-w-0">
						<span className="block text-[0.95rem] font-extrabold text-navy">My project has no microcontroller</span>
						<span className="hand mt-0.5 block text-[0.84rem] leading-snug text-navy-soft">
							There is no firmware to include. Tick this to hand the week in without it; a reviewer will see what drives
							the display instead.
						</span>
					</span>
				</label>
			)}
		</div>
	)
}
