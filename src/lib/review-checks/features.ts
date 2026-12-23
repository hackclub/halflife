import "server-only"
import { z } from "zod"
import db from "@/lib/prisma8"
import { type Approval, plainBody } from "@/lib/review-checks/approval"
import { askClaude, type ContentBlock, textBlock } from "@/lib/review-checks/claude"
import { DesignRepo } from "@/lib/review-checks/design-repo"
import { FEATURES_SCHEMA, FEATURES_SYSTEM } from "@/lib/review-checks/features-prompt"
import { uploadedImage } from "@/lib/review-checks/images"
import { type FeaturesResult, FeaturesResultSchema } from "@/lib/review-checks/results"
import { preview } from "@/lib/text"

/**
 * Fabricate's `FeaturesCheckService`: drafts an approval's "Technical features" line and checks each feature the README claims against the design, from the README, description, journal, schematics, BOM, code and pictures as the project stood when it was approved. The admin edits the line before it goes anywhere.
 */

const README_BYTES = 24 * 1024
const PATH_LIMIT = 250
const ENTRY_LIMIT = 40
const ENTRY_CHARS = 900
const SCHEMATIC_LIMIT = 6
const SCHEMATIC_BYTES = 4 * 1024 * 1024
const BOM_BYTES = 6 * 1024
const CODE_BUDGET = 120 * 1024
const CODE_FILE_BYTES = 40 * 1024
const CODE_FILE_LIMIT = 40
const PICTURE_LIMIT = 4

const README_FILE = /(^|\/)readme(\.(md|markdown|txt|rst))?$/i
const SCHEMATIC_FILE = /\.(kicad_sch|sch)$/i
const BACKUP = /-backups\//i
const EAGLE_SUPPLY = /^(supply\d*|frames)$/i
const PASSIVE_REFERENCE = /^(R|C|L|FB|TP|H|MH|JP|NT)\d/
const VENDORED =
	/(^|\/)(lib|libs|vendor|third_party|external|node_modules|\.pio|build|qmk_firmware|zmk|drivers|middlewares|cmsis|\.git[^/]*)\//i
const CODE_FILE =
	/\.(ino|c|cc|cpp|h|hpp|py|rs|go|ts|js|yaml|yml|toml|overlay|keymap|conf)$|(^|\/)(keyboard|info|vial|keymap)\.json$/i
const HEADER_FILE = /\.(h|hpp)$/i
/** Entry points first, so a feature's own code is the least likely to be left out. */
const CODE_FIRST: readonly RegExp[] = Object.freeze([
	/(^|\/)main\.\w+$/i,
	/\.ino$/i,
	/(^|\/)code\.py$/i,
	/keymap\.(c|keymap)$/i,
	/\.(yaml|yml)$/i,
])

const Answer = z.object({
	claims: FeaturesResultSchema.shape.claims,
	items: FeaturesResultSchema.shape.items,
	line: z.string(),
})

const codeRank = (path: string): number => {
	const at = CODE_FIRST.findIndex(pattern => pattern.test(path))
	return at === -1 ? CODE_FIRST.length : at
}

const depth = (path: string): number => path.split("/").length

interface Part {
	library: string
	reference: string
	value: string
}

/** The parts placed in a KiCad (current or legacy) or Eagle schematic. */
function partsIn(text: string): Part[] {
	if (text.includes('(lib_id "'))
		return text
			.split('(lib_id "')
			.slice(1)
			.map(chunk => ({
				library: /^[^"]*/.exec(chunk)?.[0] ?? "",
				reference: /\(property "Reference" "([^"]*)"/.exec(chunk)?.[1] ?? "",
				value: /\(property "Value" "([^"]*)"/.exec(chunk)?.[1] ?? "",
			}))
	if (text.includes("$Comp"))
		return [...text.matchAll(/\$Comp\r?\n([\s\S]*?)\$EndComp/g)].map(([, block = ""]) => {
			const placed = /^L (\S+) (\S+)/m.exec(block)
			return {
				library: placed?.[1] ?? "",
				reference: placed?.[2] ?? "",
				value: /^F 1 "([^"]*)"/m.exec(block)?.[1] ?? "",
			}
		})
	return [...text.matchAll(/<part\b([^>]*)>/g)].flatMap(([, attributes = ""]) => {
		const read = (key: string): string => new RegExp(String.raw`\b${key}="([^"]*)"`).exec(attributes)?.[1] ?? ""
		const library = read("library")
		if (EAGLE_SUPPLY.test(library)) return []
		return [
			{
				library: `${library}:${read("deviceset")}`,
				reference: read("name"),
				value: read("value") || read("deviceset"),
			},
		]
	})
}

/** What is placed in the schematics, with passives counted rather than listed. */
async function schematicText(repo: DesignRepo): Promise<string | null> {
	const files = repo.paths
		.filter(path => SCHEMATIC_FILE.test(path) && !VENDORED.test(path) && !BACKUP.test(path))
		.slice(0, SCHEMATIC_LIMIT)
	const parts = new Map<string, Set<string>>()
	const passives = new Map<string, number>()
	for (const path of files)
		for (const { library, reference, value } of partsIn((await repo.read(path, SCHEMATIC_BYTES))?.text ?? "")) {
			if (!reference || reference.startsWith("#") || library.startsWith("power:")) continue
			if (PASSIVE_REFERENCE.test(reference)) {
				const prefix = /^[A-Z]+/.exec(reference)?.[0] ?? reference
				passives.set(prefix, (passives.get(prefix) ?? 0) + 1)
				continue
			}
			const part = `${value} (${library})`
			parts.set(part, (parts.get(part) ?? new Set()).add(reference))
		}
	if (parts.size === 0 && passives.size === 0) return null
	const lines = [...parts].map(([part, references]) => `- ${preview([...references].join(", "), 60)}: ${part}`)
	if (passives.size > 0)
		lines.push(`- Passives and mounting: ${[...passives].map(([prefix, n]) => `${n} ${prefix}`).join(", ")}`)
	return `Parts placed in the schematics (${files.join(", ")}):\n${lines.join("\n")}`
}

async function bomText(approval: Approval, repo: DesignRepo): Promise<string | null> {
	const items = await db.orm.public.BomItem.where({ themeProjectId: approval.projectId })
		.orderBy(item => item.sortOrder.asc())
		.select("name", "purpose", "quantity")
		.all()
	if (items.length > 0) {
		const lines = items.map(item => `- ${item.quantity} × ${item.name}${item.purpose ? ` (${item.purpose})` : ""}`)
		return `BOM on Half Life:\n${lines.join("\n")}`
	}
	const [path] = repo.paths
		.filter(name => /\.csv$/i.test(name) && (/bom/i.test(name) || !name.includes("/")))
		.toSorted((a, b) => Number(/bom/i.test(b)) - Number(/bom/i.test(a)) || depth(a) - depth(b))
	const text = path && (await repo.read(path, BOM_BYTES))?.text
	return text ? `BOM (${path}):\n<bom>\n${text}\n</bom>` : null
}

/** As much of the maker's own code as fits, entry points first and headers last. */
async function codeText(repo: DesignRepo): Promise<string | null> {
	const files = repo.paths
		.filter(path => CODE_FILE.test(path) && !VENDORED.test(path) && !path.includes(".github/"))
		.toSorted(
			(a, b) =>
				codeRank(a) - codeRank(b)
				|| Number(HEADER_FILE.test(a)) - Number(HEADER_FILE.test(b))
				|| depth(a) - depth(b)
				|| a.localeCompare(b),
		)
	if (files.length === 0) return null
	let budget = CODE_BUDGET
	const blocks: string[] = []
	const leftOut: string[] = []
	for (const path of files) {
		const read =
			budget > 0 && blocks.length < CODE_FILE_LIMIT ? await repo.read(path, Math.min(CODE_FILE_BYTES, budget)) : null
		if (!read?.text.trim()) {
			leftOut.push(path)
			continue
		}
		const bytes = Buffer.byteLength(read.text)
		budget -= bytes
		const cut =
			read.size > bytes ? ` cut="first ${Math.ceil(bytes / 1024)} KB of ${Math.ceil(read.size / 1024)} KB"` : ""
		blocks.push(`<file path="${path}"${cut}>\n${read.text}\n</file>`)
	}
	const shown = `Code by the maker (${blocks.length} of ${files.length} files):\n${blocks.join("\n")}`
	return leftOut.length > 0 ? `${shown}\nCode files left out: ${leftOut.slice(0, 60).join(", ")}` : shown
}

function journalText({ entries }: Approval): string {
	if (entries.length === 0) return "Journal: no entries."
	const shown = entries.slice(-ENTRY_LIMIT)
	const lines = shown.map(
		entry => `## ${entry.date} ${entry.title}\n${preview(plainBody(entry.body, 4000), ENTRY_CHARS)}`,
	)
	return `Journal (${shown.length} of ${entries.length} entries, oldest first):\n<journal>\n${lines.join("\n\n")}\n</journal>`
}

async function questionFor(approval: Approval, repo: DesignRepo): Promise<ContentBlock[]> {
	const { paths } = repo
	const [readmePath] = paths.filter(path => README_FILE.test(path)).toSorted((a, b) => depth(a) - depth(b))
	const readme = readmePath && (await repo.read(readmePath, README_BYTES))?.text
	const listed = paths.length > PATH_LIMIT ? ` (first ${PATH_LIMIT} of ${paths.length})` : ""
	const text = [
		`Project: ${approval.title}`,
		approval.starterProjectId ? `Started from the Half Life starter project "${approval.starterProjectId}".` : null,
		`Maker's description:\n<description>\n${approval.description}\n</description>`,
		approval.changesSinceLast
			? `What the maker changed since the last review:\n<changes>\n${approval.changesSinceLast}\n</changes>`
			: null,
		`Files in the repo${listed}:\n${paths.slice(0, PATH_LIMIT).join("\n") || "(none)"}`,
		readme ? `README (${readmePath}):\n<readme>\n${readme}\n</readme>` : null,
		await schematicText(repo),
		await bomText(approval, repo),
		await codeText(repo),
		journalText(approval),
	]
	// The cover, then the latest journal pictures: the hand-in's own attachments are screenshots of carts.
	const keys = [approval.coverImageKey, ...approval.entries.flatMap(entry => entry.imageKeys).toReversed()].filter(
		key => key !== null,
	)
	const pictures = (await Promise.all([...new Set(keys)].slice(0, PICTURE_LIMIT).map(uploadedImage))).filter(
		picture => picture !== null,
	)
	return [
		textBlock(text.filter(Boolean).join("\n\n")),
		...pictures.flatMap((picture, n) => [textBlock(`Screenshot ${n + 1} from the project:`), picture]),
	]
}

/** Draft the technical features of an approval, working in `dir`. */
export async function draftFeatures(approval: Approval, dir: string): Promise<FeaturesResult> {
	const repo = await DesignRepo.open(approval.githubRepo, approval.approvedAt, dir)
	if (repo === null || repo === "private")
		return { claims: [], items: [], line: "", ref: null, skipped: repo ?? "no_repo" }
	const answer = await askClaude({
		answer: Answer,
		content: await questionFor(approval, repo),
		effort: "medium",
		maxTokens: 8000,
		schema: FEATURES_SCHEMA,
		system: FEATURES_SYSTEM,
	})
	return {
		...answer,
		line: answer.line.replaceAll(/\s+/g, " ").trim().replace(/\.$/, ""),
		ref: repo.sha,
		skipped: null,
	}
}
