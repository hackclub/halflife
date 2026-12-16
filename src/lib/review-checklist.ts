import { type RepoFileKind, THEME_REPO_REQUIREMENTS } from "@/lib/config/repo-checks"

/**
 * What a reviewer checks before deciding, as plain data both sides read.
 *
 * The reviewer console renders it into tickable steps with tooltips (`components/review/ReviewChecklist`), and the submit sheet shows the same steps to the maker before hand-in (`MakerChecklist`) – one source, so the two cannot drift into different rules. The words are written maker-first ("shown to the maker" applies to every line), which costs the reviewer tooltip its second-person deflation instructions and nothing else: the steps it tells them to deflate against are unchanged.
 *
 * Required-ness comes from `THEME_REPO_REQUIREMENTS` the way the console has always derived it: a step is required when the week requires one of its file kinds, recommended when it only recommends one, and absent when it asks for neither. Steps every week is judged on (README, BOM, time) carry no required flag.
 */

export type ReviewStepKey = "demo" | "readme" | "bom" | "pcb" | "cad" | "firmware" | "time"

export interface ChecklistStepData {
	key: ReviewStepKey
	label: string
	/** Whether the week requires this step's files, recommends them, or always asks for it (null). */
	required: boolean | null
	sections: readonly ({ kind: "para"; text: string } | { kind: "list"; items: readonly string[] })[]
}

const STEP_KINDS: { [_ in "pcb" | "cad" | "firmware"]: readonly RepoFileKind[] } = {
	cad: ["cadSource", "cadModel"],
	firmware: ["firmware"],
	pcb: ["pcbSource", "pcbFab", "logicSchematic"],
}

const para = (text: string) => ({ kind: "para", text }) as const
const list = (...items: string[]) => ({ items, kind: "list" }) as const

/**
 * The steps for one hand-in: a design week's theme rules, or a build's demo/README/time.
 *
 * `writeup` only matters for a build: the failure write-up in place of the demo video. The submit sheet asks before the maker has chosen, and passes false – the demo steps it shows are the working path, and the reel step's own guidance covers the other.
 */
export function checklistStepsFor(
	theme: string | undefined,
	kind: "design" | "build",
	writeup: boolean,
): ChecklistStepData[] {
	if (kind === "build") return buildSteps(writeup)

	// The review detail carries the theme as the enum, the store's weeks as a plain string; either way only a known theme has rules to ask after.
	const rules =
		theme === undefined ? null : (Object.entries(THEME_REPO_REQUIREMENTS).find(([key]) => key === theme)?.[1] ?? null)
	const asked = (kinds: readonly RepoFileKind[]): { required: boolean } | null => {
		if (rules === null) return { required: false }
		if (kinds.some(fileKind => rules.required.includes(fileKind))) return { required: true }
		if (kinds.some(fileKind => rules.recommended.includes(fileKind))) return { required: false }
		return null
	}
	const steps: ChecklistStepData[] = [
		{
			key: "readme",
			label: "README",
			required: null,
			sections: [
				list(
					"At least one photo or render of the project as a whole",
					"What the project is, and how it works",
					"It can be AI written, but can’t describe features that don’t exist",
				),
			],
		},
		{
			key: "bom",
			label: "BOM",
			required: null,
			sections: [
				para("A bom*.csv or a README table the grant can be checked against, with:"),
				list("Each part, named specifically", "Quantity", "Price and a link for every part the grant pays for"),
				para("Printing at home, at school or by a friend is fine, and $0 for parts they already have."),
			],
		},
	]

	const pcb = asked(STEP_KINDS.pcb)
	if (pcb) {
		const board = rules === null || [...rules.required, ...rules.recommended].includes("pcbSource")
		steps.push({
			key: "pcb",
			label: board ? "PCB" : "Schematic",
			required: pcb.required,
			sections: [
				list(
					...(board
						? [
								"KiCad: the .kicad_pro, .kicad_sch and .kicad_pcb",
								"EasyEDA: the .json or .epro export. Check the file viewer shows both the schematic and the board; some files hold both, with a button to switch",
								"Gerbers, or a zip of them, are recommended alongside",
							]
						: ["A schematic: KiCad, Logisim (.circ), Digital (.dig) or an exported EasyEDA file"]),
					"No board but electronics: a wiring diagram, schematic or pin table showing how every part connects, unless it’s a single all-in-one board",
				),
			],
		})
	}

	const cad = asked(STEP_KINDS.cad)
	if (cad)
		steps.push({
			key: "cad",
			label: "CAD",
			required: cad.required,
			sections: [
				list(
					"An editable source from Fusion, Onshape, FreeCAD or SolidWorks (.step, .f3d, .fcstd, .sldprt…), showing the whole thing assembled as it would be in real life",
					"Tinkercad, OpenSCAD, Blender and STL-only don’t count as the source",
					"Printable models (.stl, .3mf) are recommended alongside",
				),
			],
		})

	const firmware = asked(STEP_KINDS.firmware)
	if (firmware)
		steps.push({
			key: "firmware",
			label: "Firmware",
			required: firmware.required,
			sections: [
				list(
					"Source code (not only a compiled image) that does what the README says the project does",
					"Look inside zips too: firmware is sometimes only there",
				),
			],
		})

	return [
		...steps,
		{
			key: "time",
			label: "Time",
			required: null,
			sections: [para("The journal shows the work behind the hours claimed.")],
		},
	]
}

/** A build's steps, from /docs/submitting-builds: the demo (or the write-up in its place), the README it is judged against, and the build's own time. */
function buildSteps(writeup: boolean): ChecklistStepData[] {
	return [
		writeup
			? {
					key: "demo",
					label: "Write-up",
					required: null,
					sections: [
						para("Handed in as not working yet. Both halves are at least 300 characters and specific to this project:"),
						list(
							"What they expected to happen, and what actually happened",
							"What they tested to narrow it down, and what they found",
							"What they think is causing it",
							"What they would change to fix it",
						),
						para("An honest failure passes. A vague one that could be about any project doesn’t."),
					],
				}
			: {
					key: "demo",
					label: "Demo",
					required: null,
					sections: [
						list(
							"About 30 seconds of the real project, turned on and doing what it was built to do",
							"The maker explains it in a voiceover",
							"It’s the project in the README, not a different or borrowed one",
						),
					],
				},
		{
			key: "readme",
			label: "README",
			required: null,
			sections: [
				para(
					"Checked at design. The demo is judged against it: it should still say what the project does, so a reviewer can tell whether the video shows that.",
				),
			],
		},
		{
			key: "time",
			label: "Time",
			required: null,
			sections: [
				para("Only build work counts, and the journal shows it:"),
				list(
					"Building is getting the project working: sanding and finishing parts, assembly, soldering, testing and debugging the board, firmware and wiring. Design work belongs to the design",
					"Painting and art count up to 30% of the build’s time",
					"Written entries are backed by photos of the build: before and after soldering, sanding, the bug. The docs ask for about 2 an hour, but that’s a guide: fewer isn’t a reason to return on its own, only hours the photos don’t back",
					"Lapses point at the work, not the maker’s face",
				),
			],
		},
	]
}
