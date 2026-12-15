import "server-only"
import { REPO_FILE_KINDS, type RepoFileKind, readmeBomTable, THEME_REPO_REQUIREMENTS } from "@/lib/config/repo-checks"
import { Phase, type Theme } from "@/lib/enums"
import { fileUrl, forgeByHostname, hostnameOf } from "@/lib/forge"
import { plural } from "@/lib/numbers"
import { isOwnHostUrl } from "@/lib/origin"
import { containsOnshapeLink, isOnshapeLink } from "@/lib/repo"
import {
	readmeImageCount,
	readmeImageSources,
	readmeLineCount,
	readmeSchematicImage,
	readmeText,
	scannableReadme,
} from "@/lib/repo-readme"
import { repoRefFromLink } from "@/lib/repo-ref"
import { type RepoSnapshot, readRepoFileAt, snapshot } from "@/lib/repo-snapshot"
import { README_GUIDE_URL } from "@/lib/routes"
import { isRecord } from "@/lib/unknown"

/**
 * Pre-submission repo checks, ported from Hack Club Stasis (lib/github-checks) and now forge-aware.
 *
 * The checks themselves are the same on every forge – a README with enough text and photos, the BOM table a reviewer prices the week from, and the file kinds the week exists to produce. What changes per forge is how the file list and the README are read, which is why `fetchSnapshot` branches and everything below it does not.
 *
 * A forge we do not speak is still a repo a maker may hand in: `checkRepo` warns rather than blocks, exactly as it did for a GitLab link before GitLab was understood. That path stays, because Codeberg and a self-hosted Gitea are still real answers to "where is your project".
 */

export interface RepoCheck {
	/** A failed blocking check stops the hand-in. */
	blocking?: boolean
	detail?: string
	key: string
	label: string
	/** Where to read what to do about it, when a doc explains it better than the one-line detail can. */
	link?: { href: string; label: string }
	status: "pass" | "fail" | "warn"
}

export interface RepoCheckResult {
	canSubmit: boolean
	checkedAt: string
	checks: RepoCheck[]
	repo: string | null
	/** The forge could not be asked; nothing was concluded about the repo. */
	unavailable: boolean
}

const README_MIN_CHARS = 200
const README_MIN_IMAGES = 2
const README_MIN_LINES = 3

/** The paths in the repo that satisfy a file kind by name. */
function namedMatches(kind: RepoFileKind, snap: RepoSnapshot): string[] {
	const def = REPO_FILE_KINDS[kind]
	const { pattern } = def
	if (pattern) return snap.paths.filter(p => pattern.test(p))
	return snap.paths.filter(p => (def.extensions ?? []).some(ext => p.endsWith(ext)))
}

/**
 * The paths that satisfy a file kind.
 *
 * `designs` are the repo's JSON designs, which have to be read rather than matched by name (see DESIGN_JSON). A kind that accepts one falls back to them only when its own extensions found nothing, so a repo with a `.kicad_pcb` in it is never asked to have its JSON opened.
 */
function matches(kind: RepoFileKind, snap: RepoSnapshot, designs: readonly string[]): string[] {
	const named = namedMatches(kind, snap)
	if (named.length > 0 || !REPO_FILE_KINDS[kind].json) return named
	return [...designs]
}

function sample(found: readonly string[]): string {
	const shown = found
		.slice(0, 3)
		.map(p => p.split("/").pop())
		.join(", ")
	return found.length > 3 ? `${shown} and ${found.length - 3} more` : shown
}

/** The neutral CAD exchange formats. Accepted as a source, but not the editable original. */
const STEP_EXTENSIONS = [".step", ".stp"] as const

/** The native Fusion formats, which a reviewer can actually open and edit. */
const NATIVE_CAD_EXTENSIONS = [".f3d", ".f3z"] as const

/** The URLs in a project's `artifactLinks` JSON, or none when the column is empty or malformed. */
function artifactLinkUrls(links: unknown): string[] {
	if (!Array.isArray(links)) return []
	const urls: string[] = []
	for (const link of links) {
		if (!isRecord(link)) continue
		const { url } = link
		if (typeof url === "string") urls.push(url)
	}
	return urls
}

/**
 * The recommendation a repo with a STEP file earns.
 *
 * `.step` is accepted as CAD source, but it is a neutral export rather than the editable original: a reviewer cannot open it in Fusion and change the model. A repo that carries one should also carry the native file or a link to the Onshape document, so the check passes when any of those is present and warns when STEP is all there is. Null for a repo with no STEP file, which is most of them.
 *
 * The link may sit in the project description, the README or the demo links; the last two travel with the repo, which is where a reviewer opens the model.
 */
export function stepSourceCheck(input: {
	artifactLinks?: unknown
	description?: string | null
	paths: readonly string[]
	readme?: string | null
}): RepoCheck | null {
	const stepFiles = input.paths.filter(p => STEP_EXTENSIONS.some(ext => p.endsWith(ext)))
	if (stepFiles.length === 0) return null

	const nativeFiles = input.paths.filter(p => NATIVE_CAD_EXTENSIONS.some(ext => p.endsWith(ext)))
	const inDescription = input.description ? containsOnshapeLink(input.description) : false
	// The same scan bound every README check runs under, so a pathological README cannot make this regex expensive.
	const inReadme = input.readme ? containsOnshapeLink(scannableReadme(input.readme)) : false
	const inDemoLinks = artifactLinkUrls(input.artifactLinks).some(url => isOnshapeLink(url))
	const alternatives = [
		...(nativeFiles.length > 0 ? [sample(nativeFiles)] : []),
		...(inDescription ? ["a link in the description"] : []),
		...(inReadme ? ["a link in the README"] : []),
		...(inDemoLinks ? ["a link in the demo URL"] : []),
	]

	return alternatives.length > 0
		? {
				detail: `Editable source alongside ${sample(stepFiles)}: ${alternatives.join(", ")}`,
				key: "cad_editable",
				label: "Editable CAD source alongside STEP",
				status: "pass",
			}
		: {
				detail:
					"A .step file is a neutral export, not the editable original. Add at least one of: a Fusion .f3d, a .f3z, an Onshape link in your project description, an Onshape link in your README, or an Onshape link in your demo URL. Do not put the Onshape link in the repo URL.",
				key: "cad_editable",
				label: "STEP needs the editable source",
				status: "warn",
			}
}

function result(repo: string | null, checks: RepoCheck[], unavailable = false): RepoCheckResult {
	return {
		canSubmit: !checks.some(c => c.blocking && c.status === "fail"),
		checkedAt: new Date().toISOString(),
		checks,
		repo,
		unavailable,
	}
}

export async function checkRepo(
	repoLink: string | null,
	theme: Theme,
	project: { artifactLinks?: unknown; description?: string | null; phase?: Phase } = {},
): Promise<RepoCheckResult> {
	// A build is judged on its demo and journal, with the README as the yardstick – its files were checked at design, so the theme's file kinds do not block (or even warn on) a build hand-in. The repo and README floors every week owes still apply either way.
	const isBuild = project.phase === Phase.BUILD
	if (!repoLink)
		return result(null, [
			{
				blocking: true,
				detail: `Add your project's repo so a reviewer can see the files. Select "Edit details" above and add to the "Repo link" field.`,
				key: "repo",
				label: "No repo yet",
				status: "fail",
			},
		])

	const ref = repoRefFromLink(repoLink)
	if (!ref) {
		// `normalizeRepo` accepts any http(s) repo – a Codeberg project is a repo too – but the checks below talk to a forge API. Warn rather than block, so the link the maker was allowed to save is one they can hand in; a reviewer opens it by hand.
		const foreignHost = foreignRepoHost(repoLink)
		if (foreignHost) return result(repoLink, [nonForgeWarn(foreignHost)], true)
		return result(repoLink, [
			{
				blocking: true,
				detail: "Use the link to the repo itself, like github.com/you/your-project.",
				key: "repo",
				label: "Not a repo link",
				status: "fail",
			},
		])
	}

	const name = ref.fullName
	const { forge } = ref

	const unavailable = (why: string) =>
		result(
			repoLink,
			[
				{
					detail: `${why} You can still submit; a reviewer will check the repo by hand.`,
					key: "repo",
					label: "Could not check the repo",
					status: "warn",
				},
			],
			true,
		)

	const snap = await snapshot(ref)
	if (snap.kind === "unavailable") return unavailable(snap.why)
	if (snap.kind === "not-found")
		return result(repoLink, [
			{
				blocking: true,
				detail: `${name} does not exist or is private. Make it public so a reviewer can open it.`,
				key: "repo",
				label: "Repo not found",
				status: "fail",
			},
		])

	const { readme, truncated } = snap

	const { bomTable, recommended: themeRecommended, required: themeRequired } = THEME_REPO_REQUIREMENTS[theme]
	const required = isBuild ? [] : themeRequired
	const recommended = isBuild ? [] : themeRecommended
	// Reading the repo's JSON is what finds an EasyEDA design, so it is done only when a kind that accepts one has found nothing by name – which for a PCB week is a repo exported from EasyEDA, and for every other repo never happens.
	const designs = [...required, ...recommended].some(
		kind => REPO_FILE_KINDS[kind].json && namedMatches(kind, snap).length === 0,
	)
		? await snap.designs()
		: []

	const checks: RepoCheck[] = [
		{ detail: name, key: "repo", label: `Public ${forge.label} repo`, status: "pass" },
		readme === null
			? {
					blocking: true,
					detail: "Add a README.md saying what the project is, how it works, and why you made it.",
					key: "readme",
					label: "README missing",
					link: { href: README_GUIDE_URL, label: "What goes in a README" },
					status: "fail",
				}
			: { key: "readme", label: "README", status: "pass" },
	]
	const readmeChars = readme === null ? 0 : readmeText(readme).length
	const imageCount = readme === null ? 0 : readmeImageCount(readme)
	const readmeLines = readme === null ? 0 : readmeLineCount(readme)

	checks.push(
		readme !== null && readmeChars >= README_MIN_CHARS
			? { detail: `${readmeChars} characters`, key: "readme_length", label: "README length", status: "pass" }
			: {
					blocking: true,
					detail: `Add at least ${README_MIN_CHARS} characters about what the project is and how it works. The README has ${readmeChars} once images are removed.`,
					key: "readme_length",
					label: "README too short",
					link: { href: README_GUIDE_URL, label: "What goes in a README" },
					status: "fail",
				},
		readme !== null && readmeLines >= README_MIN_LINES
			? { detail: `${readmeLines} lines of text`, key: "readme_lines", label: "README lines", status: "pass" }
			: {
					blocking: true,
					detail: `Write at least ${README_MIN_LINES} lines about what the project is and how it works. The README has ${plural(readmeLines, "line")} of text once images are removed.`,
					key: "readme_lines",
					label: "README too few lines",
					link: { href: README_GUIDE_URL, label: "What goes in a README" },
					status: "fail",
				},
		readme !== null && imageCount >= README_MIN_IMAGES
			? { detail: `${imageCount} images`, key: "readme_photo", label: "Photos in the README", status: "pass" }
			: {
					blocking: true,
					detail: `Add at least ${README_MIN_IMAGES} images of the project: renders, screenshots of the board, or photos. The README has ${imageCount}.`,
					key: "readme_photo",
					label: imageCount === 0 ? "No photos in the README" : "Not enough photos in the README",
					link: { href: README_GUIDE_URL, label: "What goes in a README" },
					status: "fail",
				},
	)

	if (readme !== null && bomTable && !isBuild) {
		const table = readmeBomTable(scannableReadme(readme), bomTable.minRows)
		checks.push(
			table
				? {
						detail: plural(table.rows, "row"),
						key: "readme_bom",
						label: "BOM table in README",
						status: "pass",
					}
				: {
						detail: `Recommended, not required: add a Markdown table with one row per part or material, a column headed Part, Component, Item, Description, Material, Product, or Name, and a column headed Price, Cost, Link, URL, Supplier, Vendor, Total, or Amount. The README needs at least ${plural(bomTable.minRows, "row")} to count.`,
						key: "readme_bom",
						label: "No BOM table in the README",
						link: { href: README_GUIDE_URL, label: "What goes in a README" },
						status: "warn",
					},
		)
	}

	// A week that requires a schematic wants a picture of it in the README as well as the file. Only a warning, and it says what it looked at: a schematic can be in the README under a name the words do not catch.
	if (readme !== null && required.includes("logicSchematic")) {
		const schematicImage = readmeSchematicImage(readme)
		checks.push(
			schematicImage
				? {
						detail: "An image in the README is named as a schematic",
						key: "readme_schematic",
						label: "Schematic picture in the README",
						status: "pass",
					}
				: {
						detail:
							imageCount === 0
								? "The README has no images, so none of them mentions a schematic in its alt text or path. Add a picture of the schematic and caption it as one."
								: `None of the ${plural(imageCount, "image")} in the README mentions a schematic in its alt text or path. Add a picture of the schematic and caption it as one.`,
						key: "readme_schematic",
						label: "No schematic picture in the README",
						link: { href: README_GUIDE_URL, label: "What goes in a README" },
						status: "warn",
					},
		)
	}

	// A BOM.md is the parts list under its old name. The platform reads the CSV, so the one change is the file's name, and the message says so rather than leaving the maker to guess.
	const bomMarkdown = snap.paths.some(path => /(^|\/)bom\.md$/.test(path))

	for (const kind of required) {
		const found = matches(kind, snap, designs)
		const def = REPO_FILE_KINDS[kind]
		checks.push(
			found.length > 0
				? { detail: sample(found), key: kind, label: def.label, status: "pass" }
				: truncated
					? // Not found in a list the forge cut short is not the same as not
						// there, so it cannot block – a reviewer checks by hand instead.
						{
							detail: `The repo is too big for ${forge.label} to list in full, so this could not be confirmed. ${def.missing}`,
							key: kind,
							label: `${def.label} not found`,
							status: "warn",
						}
					: {
							blocking: true,
							detail:
								kind === "bom" && bomMarkdown
									? "Found a BOM.md file. Rename it to BOM.csv – the same parts list, saved as CSV. The table in the README can stay."
									: def.missing,
							key: kind,
							label: `${def.label} missing`,
							status: "fail",
						},
		)
	}
	for (const kind of recommended) {
		const found = matches(kind, snap, designs)
		const def = REPO_FILE_KINDS[kind]
		checks.push(
			found.length > 0
				? { detail: sample(found), key: kind, label: def.label, status: "pass" }
				: {
						detail: `${def.missing}. Not required; add it if it fits your project.`,
						key: kind,
						label: `${def.label} not found`,
						status: "warn",
					},
		)
	}

	// A STEP export passes the CAD source check, but it is not the file a reviewer can edit, so a repo that carries one is offered the native or Onshape alternative as a recommendation rather than a refusal.
	const step = stepSourceCheck({
		artifactLinks: project.artifactLinks,
		description: project.description,
		paths: snap.paths,
		readme,
	})
	if (step && !isBuild) checks.push(step)

	return result(repoLink, checks)
}

/**
 * The hostname of a repo link on a service we do not speak, or null.
 *
 * `repoRefFromLink` returns null for two different things: a URL for a forge we do not know (Codeberg, a self-hosted Gitea) and a string that is not a repo at all. Only the first is worth a warning – the maker saved a real repo, just not one these checks can read – so this tells them apart by shape: a parseable URL or hostname with at least two path segments (`owner/name`), which is what every forge's repo URL has.
 *
 * A GitLab repo with a traversal segment is *also* refused by `parseRepoRef`, but it belongs to a forge we know; letting it fall through to the warning would say "another service" about gitlab.com. So a known forge's host is excluded here too, and such a link reads as malformed instead.
 */
function foreignRepoHost(link: string): string | null {
	const host = hostnameOf(link)
	if (!host) return null
	if (forgeByHostname(host)) return null
	const withScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(link) ? link : `https://${link}`
	try {
		const { pathname } = new URL(withScheme)
		return pathname.split("/").filter(Boolean).length >= 2 ? host : null
	} catch {
		return null
	}
}

/** A repo on a host we cannot read: a hand-check, not a failure. */
function nonForgeWarn(host: string): RepoCheck {
	return {
		detail: `${host} is not a service Half Life can read, so these file checks cannot run. You can still submit; a reviewer will open the repo by hand.`,
		key: "repo",
		label: "Repo is on another service",
		status: "warn",
	}
}

/**
 * The images the repo's README embeds, as absolute http(s) links. A relative path is read from the repo's default branch, as the forge renders it. None when the repo can't be read.
 */
/** A README picture linked as a file's web page (`github.com/…/blob/…`, GitLab's `/-/blob/`) points at its raw bytes instead, since the page itself is HTML and shows as a broken image. */
const rawFileUrl = (source: string): string =>
	source
		.replace(/^https?:\/\/github\.com\/([^/]+\/[^/]+)\/(?:blob|raw)\/(.+)$/i, "https://raw.githubusercontent.com/$1/$2")
		.replace(/^(https?:\/\/gitlab\.com\/.+?)\/-\/blob\//i, "$1/-/raw/")

const withoutExtension = (file: string): string => file.replace(/\.[^./]+$/, "")

/** A relative README picture as the repo spells it. The raw host is case-sensitive, so `Images/a.png` for `IMAGES/a.png` is a broken image; a path missing its extension takes the one file it names. Null when the repo has no such file. */
function repoImagePath(source: string, snap: RepoSnapshot): string | null {
	if (/^([a-z][a-z\d+.-]*:|\/\/)/i.test(source) || snap.files.length === 0) return source
	let path: string
	try {
		path = decodeURIComponent(source.replace(/[?#].*$/, "").replace(/^\.?\//, "")).toLowerCase()
	} catch {
		return source
	}
	const stems = snap.files.filter(file => withoutExtension(file.toLowerCase()) === path)
	const found = snap.files.find(file => file.toLowerCase() === path) ?? (stems.length === 1 ? stems[0] : undefined)
	if (found) return found.split("/").map(encodeURIComponent).join("/")
	return snap.truncated ? source : null
}

export async function readmeImageUrls(repoLink: string | null): Promise<string[]> {
	const ref = repoRefFromLink(repoLink)
	if (!ref) return []
	const snap = await snapshot(ref)
	if (snap.kind !== "ok" || !snap.readme) return []
	const raw =
		ref.forge.id === "gitlab"
			? `https://${ref.forge.hostname}/${ref.ownerPath}/${ref.repo}/-/raw/HEAD/`
			: `https://raw.githubusercontent.com/${ref.ownerPath}/${ref.repo}/HEAD/`
	const urls = readmeImageSources(snap.readme).flatMap(source => {
		const path = repoImagePath(source, snap)
		if (path === null) return []
		try {
			const url = new URL(rawFileUrl(path.replace(/^\//, "")), raw)
			// A README picture at our own host would be auto-loaded by the Unified screenshot picker in a
			// reviewer's browser – a credentialed GET at a maker-chosen path, like the journal guard refuses.
			return url.protocol === "https:" || url.protocol === "http:" ? (isOwnHostUrl(url.href) ? [] : [url.href]) : []
		} catch {
			return []
		}
	})
	return [...new Set(urls)]
}

const GITHUB_ATTACHMENT = /^https:\/\/github\.com\/user-attachments\/assets\/([0-9a-f-]{36})$/i

/** Whether a link is a README's pasted GitHub image, which loads only for a signed-in GitHub visitor (a 404 in an `<img>` here, and to Airtable). */
export const isGithubAttachment = (url: string): boolean => GITHUB_ATTACHMENT.test(url)

/**
 * The README's pasted GitHub images, each mapped to the URL GitHub signed for its own rendering of the README. A signed URL lasts about five minutes, so it is fetched when it is about to be loaded – by the picker's page, or by Airtable at the send – and never stored. Empty when the repo is not a readable GitHub repo or none of `urls` is such an image.
 */
export async function signedGithubAttachments(
	repoLink: string | null,
	urls: readonly string[],
): Promise<{ [url: string]: string }> {
	const ref = repoRefFromLink(repoLink)
	if (ref?.forge.id !== "github" || !urls.some(isGithubAttachment)) return {}
	// The snapshot is what refuses a private repo; the rendering below is read with the server's token.
	if ((await snapshot(ref)).kind !== "ok") return {}
	const token = process.env.GITHUB_TOKEN
	let html: string
	try {
		const res = await fetch(`https://api.github.com/repos/${ref.ownerPath}/${ref.repo}/readme`, {
			cache: "no-store",
			headers: { Accept: "application/vnd.github.html", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
			signal: AbortSignal.timeout(10_000),
		})
		if (!res.ok) return {}
		html = await res.text()
	} catch {
		return {}
	}
	const signed: { [url: string]: string } = {}
	for (const url of urls) {
		const id = GITHUB_ATTACHMENT.exec(url)?.[1]
		const match = id
			? new RegExp(
					String.raw`https://private-user-images\.githubusercontent\.com/\d+/\d+-${id}\.\w+\?jwt=[\w.-]+`,
					"i",
				).exec(html)
			: null
		const [found] = match ?? []
		if (found) signed[url] = found
	}
	return signed
}

/**
 * A link to the first file in the repo whose path matches, or null.
 *
 * Reads the same cached file list the checks use, so asking costs nothing extra when a check has just run – which, at submit, it always has. Shallowest match wins, so a root JOURNAL.md beats one in a subfolder.
 */
export async function findRepoFile(repoLink: string | null, test: RegExp): Promise<string | null> {
	const ref = repoRefFromLink(repoLink)
	if (!ref) return null
	const path = await findRepoFilePath(repoLink, test)
	if (!path) return null
	const encoded = path.split("/").map(encodeURIComponent).join("/")
	return fileUrl(ref.forge, ref.ownerPath, ref.repo, encoded)
}

/**
 * The shallowest path in the repo whose name matches, or null.
 *
 * The same search `findRepoFile` runs, but returning the path rather than a web link – for callers that mean to read the file's bytes rather than point at it, such as the BOM import. Reads the same cached file list, so calling both for one project costs one fetch.
 *
 * `avoid` names a path that is a generated copy rather than a source. The BOM import passes the sync's own `BOM.csv`: with that file in the repo, it is usually the shallowest match, and reading it back can only echo what the platform already holds instead of the maker's own export sitting beside it. It is still returned when it is the only match, because a hand-written `BOM.csv` is a real source.
 */
export async function findRepoFilePath(
	repoLink: string | null,
	test: RegExp,
	opts: { avoid?: string } = {},
): Promise<string | null> {
	const ref = repoRefFromLink(repoLink)
	if (!ref) return null
	const snap = await snapshot(ref)
	if (snap.kind !== "ok") return null
	const hits = snap.files.filter(f => test.test(f)).toSorted((a, b) => a.split("/").length - b.split("/").length)
	const preferred = opts.avoid ? hits.find(path => path !== opts.avoid) : undefined
	return preferred ?? hits[0] ?? null
}

/**
 * The text of one file in the repo, or null when it cannot be read.
 *
 * The two forges speak differently here – GitHub's contents API answers with base64, GitLab's raw endpoint with the bytes – so this is the one place that difference lives. It reads the file at HEAD, the default branch, and treats a missing, binary or oversized file as simply unreadable: the caller has picked a path it matched in the same file list, so "not there" is a race, not an error worth a different message.
 */
export function readRepoFile(repoLink: string | null, path: string): Promise<string | null> {
	const ref = repoRefFromLink(repoLink)
	if (!ref) return Promise.resolve(null)
	return readRepoFileAt(ref, path)
}
