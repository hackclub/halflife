import "server-only"
import { open, readdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import sharp from "sharp"
import { z } from "zod"
import { type Approval, type ApprovalEntry, clockOf, type Recording } from "@/lib/review-checks/approval"
import { askClaude, type ContentBlock, jpegBlock, textBlock } from "@/lib/review-checks/claude"
import { command } from "@/lib/review-checks/command"
import { LAPSE_SCHEMA, LAPSE_SYSTEM, SAMPLE_SECONDS } from "@/lib/review-checks/lapse-prompt"
import { type WatchResult, type WatchSegment, WatchSegmentSchema } from "@/lib/review-checks/results"
import { isProxiedMediaUrl } from "@/lib/review-platform/offline"
import { preview } from "@/lib/text"

/**
 * Fabricate's `LapseWatchService`: watches a whole Lapse recording for the deflation draft. It samples a frame every 30 seconds of recorded time, merges the frames where the screen didn't change, reads each one's window title with tesseract, tiles them into contact sheets and has Claude account for every moment as activity segments, asking again when its answer leaves gaps. Stretches of 5 minutes or more with nothing changing are kept beside that, and count as idle whatever Claude said.
 */

const COLUMNS = 4
const TILES_PER_SHEET = COLUMNS * COLUMNS
/** Few enough for Claude to answer inside the 50 seconds Orchard's gateway holds a call to the proxy open. */
const TILES_PER_CALL = TILES_PER_SHEET * 6
const TILE_WIDTH = 392
const TILE_HEIGHT = 221
const TILE_GAP = 2
const FRAME_WIDTH = 1600
/** The share of the picture that has to change for a frame to be its own tile. */
const CHANGED = 0.004
const STILL_SECONDS = 300
const TITLE_SHARE = 0.035
const MAX_BYTES = 1024 ** 3
const MAX_REDIRECTS = 3
const TOOL_TIMEOUT_MS = 900_000
const ATTEMPTS = 3
const STRIPS_PER_BATCH = 24
const BATCHES_AT_ONCE = 2

interface Tile {
	file: string
	from: number
	thumb: Buffer
	title: string | null
	to: number
}

const Answer = z.object({ segments: z.array(WatchSegmentSchema) })

async function download(address: string, path: string): Promise<void> {
	let url = address
	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		// Checked on every hop, so a recording can never point this at an internal address.
		if (!isProxiedMediaUrl(url)) throw new Error("The recording isn't on a Hack Club host")
		const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(TOOL_TIMEOUT_MS) })
		const location = res.headers.get("location")
		if (res.status >= 300 && res.status < 400 && location) {
			await res.body?.cancel()
			url = new URL(location, url).toString()
			continue
		}
		if (!res.ok || !res.body || !(res.headers.get("content-type") ?? "").startsWith("video/")) {
			await res.body?.cancel()
			throw new Error(`The recording couldn't be downloaded (${res.status})`)
		}
		const file = await open(path, "w")
		const reader = res.body.getReader()
		try {
			let total = 0
			while (true) {
				const { done, value } = await reader.read()
				if (done) return
				total += value.byteLength
				if (total > MAX_BYTES) throw new Error("The recording is over 1 GB")
				await file.write(value)
			}
		} finally {
			await reader.cancel().catch(() => undefined)
			await file.close()
		}
	}
	throw new Error("The recording redirected too many times")
}

/** One frame every 30 seconds of recorded time, whatever speed the video plays at. */
async function sample(path: string, duration: number, dir: string): Promise<{ at: number; file: string }[]> {
	const probed = await command("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path], {
		timeoutMs: TOOL_TIMEOUT_MS,
	})
	const length = Number(probed.trim())
	if (!(length > 0)) throw new Error("The recording couldn't be read")
	const count = Math.max(Math.floor(duration / SAMPLE_SECONDS), 1)
	await command(
		"ffmpeg",
		[
			"-hide_banner",
			"-loglevel",
			"error",
			"-nostdin",
			"-i",
			path,
			"-vf",
			`fps=${(count / length).toFixed(6)},scale=${FRAME_WIDTH}:-2`,
			"-q:v",
			"4",
			join(dir, "frame_%05d.jpg"),
		],
		{ timeoutMs: TOOL_TIMEOUT_MS },
	)
	const files = (await readdir(dir)).filter(name => /^frame_\d+\.jpg$/.test(name)).toSorted()
	if (files.length === 0) throw new Error("No frames came out of the recording")
	const step = duration / files.length
	return files.map((name, n) => ({ at: (n + 0.5) * step, file: join(dir, name) }))
}

const thumbnail = (file: string): Promise<Buffer> =>
	sharp(file).resize(320, 180, { fit: "fill" }).greyscale().raw().toBuffer()

function changedShare(a: Buffer, b: Buffer): number {
	let changed = 0
	for (let i = 0; i < a.length; i++) if (Math.abs((a[i] ?? 0) - (b[i] ?? 0)) > 16) changed++
	return changed / a.length
}

/** The top of a frame, where the window and tab titles are. */
async function titleStrip(file: string): Promise<Buffer> {
	const { height, width } = await sharp(file).metadata()
	const strip = Math.min(Math.max(Math.round(height * TITLE_SHARE), 12), height)
	return sharp(file).extract({ height: strip, left: 0, top: 0, width }).greyscale().png().toBuffer()
}

/** What each strip says, null where nothing reads. One tesseract reads them all, since starting it costs more than reading a strip. */
async function readStrips(strips: readonly Buffer[], list: string): Promise<(string | null)[]> {
	try {
		const paths = await Promise.all(
			strips.map(async (strip, n) => {
				const path = `${list}.${n}.png`
				const { width } = await sharp(strip).metadata()
				await sharp(strip)
					.resize({ width: width * 2 })
					.toFile(path)
				return path
			}),
		)
		await writeFile(list, `${paths.join("\n")}\n`)
		const read = await command("tesseract", [list, "-", "--psm", "7"], {
			env: { OMP_THREAD_LIMIT: "1" },
			timeoutMs: TOOL_TIMEOUT_MS,
		})
		const pages = read.split("\f")
		// Without a page for each strip there is no telling whose title is whose.
		if (pages.length !== strips.length) return strips.map(() => null)
		return pages.map(page => preview(page.replaceAll(/\s+/g, " ").trim(), 120) || null)
	} catch {
		return strips.map(() => null)
	}
}

/** Read the titles of the tiles, once for each run of tiles whose top didn't change. */
async function addTitles(tiles: readonly Tile[], dir: string): Promise<void> {
	const runs: { pixels: Buffer; strip: Buffer; tiles: Tile[] }[] = []
	for (const tile of tiles) {
		const strip = await titleStrip(tile.file)
		const pixels = await sharp(strip).raw().toBuffer()
		const last = runs.at(-1)
		if (last && changedShare(last.pixels, pixels) < CHANGED) last.tiles.push(tile)
		else runs.push({ pixels, strip, tiles: [tile] })
	}
	const batches = Array.from({ length: Math.ceil(runs.length / STRIPS_PER_BATCH) }, (_, n) =>
		runs.slice(n * STRIPS_PER_BATCH, (n + 1) * STRIPS_PER_BATCH),
	)
	for (let n = 0; n < batches.length; n += BATCHES_AT_ONCE)
		await Promise.all(
			batches.slice(n, n + BATCHES_AT_ONCE).map(async (batch, k) => {
				const titles = await readStrips(
					batch.map(run => run.strip),
					join(dir, `titles_${n + k}`),
				)
				for (const [i, run] of batch.entries()) for (const tile of run.tiles) tile.title = titles[i] ?? null
			}),
		)
}

/** Frames that barely differ from the start of their run become one tile. */
async function tilesFrom(frames: readonly { at: number; file: string }[], dir: string): Promise<Tile[]> {
	const tiles: Tile[] = []
	for (const { at, file } of frames) {
		const thumb = await thumbnail(file)
		const last = tiles.at(-1)
		if (last && changedShare(last.thumb, thumb) < CHANGED) last.to = at
		else tiles.push({ file, from: at, thumb, title: null, to: at })
	}
	await addTitles(tiles, dir)
	return tiles
}

const labelOf = (tile: Tile): string =>
	tile.to - tile.from < SAMPLE_SECONDS ? clockOf(tile.from) : `${clockOf(tile.from)}-${clockOf(tile.to)}`

async function sheetOf(tiles: readonly Tile[], labels: readonly string[]): Promise<Buffer> {
	const place = (n: number): { left: number; top: number } => ({
		left: (n % COLUMNS) * (TILE_WIDTH + TILE_GAP),
		top: Math.floor(n / COLUMNS) * (TILE_HEIGHT + TILE_GAP),
	})
	const pictures = await Promise.all(
		tiles.map(async (tile, n) => ({
			input: await sharp(tile.file).resize(TILE_WIDTH, TILE_HEIGHT, { fit: "fill" }).png().toBuffer(),
			...place(n),
		})),
	)
	const rows = Math.ceil(tiles.length / COLUMNS)
	const sheet = await sharp({
		create: {
			background: "#ff0000",
			channels: 3,
			height: rows * (TILE_HEIGHT + TILE_GAP) - TILE_GAP,
			width: COLUMNS * (TILE_WIDTH + TILE_GAP) - TILE_GAP,
		},
	})
		.composite(pictures)
		.png()
		.toBuffer()
	const stamped = labels.map((label, n) => ({
		input: {
			text: {
				dpi: 96,
				font: "DejaVu Sans Bold 12",
				rgba: true,
				text: `<span foreground="yellow" background="black"> ${label} </span>`,
			},
		},
		...place(n),
	}))
	try {
		return await sharp(sheet).composite(stamped).jpeg({ quality: 85 }).toBuffer()
	} catch {
		// Without a font to draw with, the times listed before each sheet still say which tile is when.
		return sharp(sheet).jpeg({ quality: 85 }).toBuffer()
	}
}

/** What Claude needs to tell this project's work from anything else. */
const contextOf = (approval: Approval, entry: ApprovalEntry): string =>
	[
		`Project: ${approval.title}`,
		`Description: ${preview(approval.description, 600)}`,
		`Journal entry this recording is linked from: ${entry.title}`,
		preview(entry.body.replaceAll(/!\[[^\]]*\]\([^)]*\)/g, "[image]"), 1500),
	].join("\n")

async function questionFor(
	tiles: readonly Tile[],
	{ context, duration, from, to }: { context: string; duration: number; from: number; to: number },
): Promise<ContentBlock[]> {
	const titles: string[] = []
	let last: string | null = null
	for (const tile of tiles) {
		if (tile.title && tile.title !== last) titles.push(`${clockOf(tile.from)} ${tile.title}`)
		last = tile.title
	}
	const sheets = Math.ceil(tiles.length / TILES_PER_SHEET)
	const blocks = [
		textBlock(
			[
				context,
				titles.length > 0
					? `Top of the screen read by OCR when it changes (window and tab titles; may be garbled):\n${titles.join("\n")}`
					: null,
				`Recording length ${clockOf(duration)}. Account for ${clockOf(from)} to ${clockOf(to)} (${from}s to ${to}s). ${tiles.length} tiles on ${sheets} sheet(s) follow.`,
			]
				.filter(Boolean)
				.join("\n\n"),
		),
	]
	for (let n = 0; n < sheets; n++) {
		const part = tiles.slice(n * TILES_PER_SHEET, (n + 1) * TILES_PER_SHEET)
		const labels = part.map(labelOf)
		blocks.push(textBlock(`Sheet ${n + 1}: ${labels.join(", ")}`), jpegBlock(await sheetOf(part, labels)))
	}
	return blocks
}

/** The stretches of the range that no segment covers, over one sample's worth. */
function gapsIn(segments: readonly WatchSegment[], from: number, to: number): [number, number][] {
	const gaps: [number, number][] = []
	let at = from
	for (const segment of segments.toSorted((a, b) => a.from_s - b.from_s)) {
		if (segment.from_s > at + SAMPLE_SECONDS) gaps.push([at, segment.from_s])
		at = Math.max(at, segment.to_s)
	}
	if (at < to - SAMPLE_SECONDS) gaps.push([at, to])
	return gaps
}

const startOf = (tile: Tile | undefined): number => Math.round((tile?.from ?? 0) - SAMPLE_SECONDS / 2)

/** Watch one recording in full, working in `dir`. */
export async function watchRecording(
	approval: Approval,
	entry: ApprovalEntry,
	recording: Recording,
	dir: string,
): Promise<WatchResult> {
	const duration = Math.round(recording.seconds)
	if (!recording.url || duration <= 0) throw new Error("The recording has no video to watch")
	const video = join(dir, "video.mp4")
	await download(recording.url, video)
	const tiles = await tilesFrom(await sample(video, duration, dir), dir)
	const context = contextOf(approval, entry)

	const segments: WatchSegment[] = []
	let incomplete = false
	for (let n = 0; n < tiles.length; n += TILES_PER_CALL) {
		const chunk = tiles.slice(n, n + TILES_PER_CALL)
		const from = n === 0 ? 0 : startOf(chunk[0])
		const to = n + TILES_PER_CALL >= tiles.length ? duration : startOf(tiles[n + TILES_PER_CALL])
		const content = await questionFor(chunk, { context, duration, from, to })
		let found: WatchSegment[] = []
		let gaps: [number, number][] = []
		for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
			const answer = await askClaude({
				answer: Answer,
				content,
				effort: "high",
				maxTokens: 32_000,
				schema: LAPSE_SCHEMA,
				system: LAPSE_SYSTEM,
			})
			found = answer.segments
			gaps = gapsIn(found, from, to)
			if (gaps.length === 0) break
			const missed = gaps.map(([a, b]) => `${clockOf(a)}-${clockOf(b)}`).join(", ")
			content.push(textBlock(`Your answer left gaps: ${missed}. Account for the whole range.`))
		}
		segments.push(...found)
		incomplete ||= gaps.length > 0
	}
	return {
		duration,
		gaps: incomplete,
		segments: segments.toSorted((a, b) => a.from_s - b.from_s),
		stillRuns: tiles
			.filter(tile => tile.to - tile.from + SAMPLE_SECONDS >= STILL_SECONDS)
			.map(tile => [Math.round(tile.from - SAMPLE_SECONDS / 2), Math.round(tile.to + SAMPLE_SECONDS / 2)]),
	}
}
