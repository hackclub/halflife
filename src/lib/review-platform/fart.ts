import "server-only"
import { extname } from "node:path"
import { jsonOrNull } from "@/lib/unknown"

/** The calls the review file viewer's routes make to FART (`FART_URL`, hackclub/fart), authenticated with `FART_TOKEN`. FART's README lists the endpoints. */

const CHECKABLE: ReadonlySet<string> = new Set(["kicad_pcb", "kicad_sch", "kicad_pro"])
const REQUEST_TIMEOUT_MS = 15_000

const fartUrl = (): string => (process.env.FART_URL ?? "").trim().replace(/\/+$/, "")

export const fartToken = (): string => (process.env.FART_TOKEN ?? "").trim()

export const fartAvailable = (): boolean => fartUrl() !== "" && fartToken() !== ""

export function fartEndpoint(repo: string, action: string, query: { [_: string]: string }): string {
	// FART names a repo on another host by its domain, and its actions then follow a `-`.
	const target = repo.split("/")[0]?.includes(".") ? `${repo}/-` : repo
	return `${fartUrl()}/api/repos/${target}/${action}?${new URLSearchParams(query)}`
}

/** FART's answer and status, or null when it could not be reached or sent something other than JSON. */
export async function fartJson(
	repo: string,
	action: string,
	query: { [_: string]: string },
	method: "GET" | "POST" = "GET",
): Promise<{ body: unknown; status: number } | null> {
	try {
		const response = await fetch(fartEndpoint(repo, action, query), {
			cache: "no-store",
			headers: { Accept: "application/json", Authorization: `Bearer ${fartToken()}` },
			method,
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
		})
		const body = await jsonOrNull(response)
		return body === null ? null : { body, status: response.status }
	} catch {
		return null
	}
}

/** Whether FART's KiCad worker can run DRC and ERC on this file. */
export const isCheckable = (path: string): boolean => CHECKABLE.has(extname(path).slice(1).toLowerCase())
