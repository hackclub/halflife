"use client"

import { useRouter } from "next/navigation"
import { type KeyboardEvent as ReactKeyboardEvent, useCallback, useEffect, useRef, useState } from "react"
import { Modal } from "@/app/components/ui/Modal"
import { uncheckedRoute } from "@/lib/routes"
import { rpc } from "@/lib/rpc/client"
import {
	type AdminNavGroup,
	type AdminPaletteEntry,
	clipboardUserIdentifier,
	exactUser,
	hasUserDirectory,
	isUserIdentifier,
	type PaletteUser,
	paletteEntries,
} from "./admin-nav"

/** The directory's users matching a query, for the palette to tell whether one of them is named outright. Null when the request fails or is cancelled, so a caller showing an answer can tell a failure from an empty directory. */
const findUsers = async (term: string, signal: AbortSignal): Promise<PaletteUser[] | null> => {
	try {
		const { items } = await rpc.admin.listUsers({ q: term }, { signal })
		// The directory shows "-" for an account with no name, so that placeholder is not a name here.
		return items.map(user => ({
			email: user.email,
			id: user.id,
			name: user.name === "-" ? null : user.name,
			slackId: user.slackId,
		}))
	} catch {
		return null
	}
}

/** Where a search of the clipboard has got to: still looking, nothing found, the clipboard could not be read, or the directory could not be asked. `term` is null only until the clipboard has been read, before anything is known to search for. */
interface ClipboardSearch {
	phase: "searching" | "not-found" | "unreadable" | "failed"
	term: string | null
}

/** The line a clipboard search shows while it runs and when it ends without a profile to open. */
const clipboardSearchMessage = (search: ClipboardSearch): string => {
	if (search.phase === "unreadable") return "Could not read the clipboard. Check this site's permissions."
	if (search.phase === "failed")
		return `Could not search for user ${search.term ?? "on the clipboard"}. Try pressing Ctrl I again.`
	if (search.phase === "not-found")
		return search.term
			? `No user found for ${search.term}.`
			: "No user found on the clipboard. Copy a Slack ID or email address first."
	return search.term ? `Searching for user ${search.term}…` : "Searching for user on the clipboard…"
}

/**
 * Jump to any admin page from the keyboard, and search the users directory without leaving the keyboard either. Opened with Ctrl K or Cmd K from anywhere in the console, or the button in the header. Ctrl I (or Cmd I) instead searches for whoever is on the clipboard – the Slack ID or email just copied – and opens their profile when the directory names them.
 */
export function AdminPalette({ groups }: Readonly<{ groups: AdminNavGroup[] }>) {
	const router = useRouter()
	const [open, setOpen] = useState(false)
	const [query, setQuery] = useState("")
	const [active, setActive] = useState(0)
	// The directory's answer for the query it was asked, so an answer for an earlier query is never shown for a later one.
	const [lookup, setLookup] = useState<{ query: string; users: PaletteUser[] } | null>(null)
	const [clipboardSearch, setClipboardSearch] = useState<ClipboardSearch | null>(null)
	// Which clipboard search may still act, and the request it is waiting on: closing the popup, pressing Ctrl I again or leaving the console all take the right to act away, so a late answer never opens a profile nobody is looking at any more.
	const clipboardRun = useRef(0)
	const clipboardAbort = useRef<AbortController | null>(null)
	const inputRef = useRef<HTMLInputElement>(null)
	const term = query.trim()
	const canFindUsers = hasUserDirectory(groups)

	/** Stops a clipboard search and forgets its answer, so nothing it was waiting on can still open. */
	const cancelClipboardSearch = useCallback((): void => {
		clipboardRun.current += 1
		clipboardAbort.current?.abort()
		clipboardAbort.current = null
		setClipboardSearch(null)
	}, [])

	const close = useCallback((): void => {
		cancelClipboardSearch()
		setOpen(false)
		setQuery("")
		setActive(0)
	}, [cancelClipboardSearch])

	/**
	 * Reads the clipboard, searches the directory for the identifier it holds, and opens that user's profile outright. The popup is opened before the clipboard is read, so the wait is visible from the keypress and a refusal to read it is shown there rather than looking like nothing happened.
	 */
	const searchClipboard = useCallback((): void => {
		clipboardAbort.current?.abort()
		const controller = new AbortController()
		clipboardAbort.current = controller
		const run = clipboardRun.current + 1
		clipboardRun.current = run
		setOpen(false)
		setQuery("")
		setActive(0)
		setClipboardSearch({ phase: "searching", term: null })
		const search = async (): Promise<void> => {
			let text: string
			try {
				text = await navigator.clipboard.readText()
			} catch {
				if (clipboardRun.current === run) setClipboardSearch({ phase: "unreadable", term: null })
				return
			}
			if (clipboardRun.current !== run) return
			const identifier = clipboardUserIdentifier(text)
			if (!identifier) {
				setClipboardSearch({ phase: "not-found", term: null })
				return
			}
			setClipboardSearch({ phase: "searching", term: identifier })
			const users = await findUsers(identifier, controller.signal)
			if (clipboardRun.current !== run || controller.signal.aborted) return
			if (!users) {
				setClipboardSearch({ phase: "failed", term: identifier })
				return
			}
			const person = exactUser(identifier, users)
			if (!person) {
				setClipboardSearch({ phase: "not-found", term: identifier })
				return
			}
			close()
			router.push(uncheckedRoute(`/admin/users/${person.id}`))
		}
		void search()
	}, [close, router])

	// Leaving the console takes a running clipboard search's right to act away with it.
	useEffect(
		() => () => {
			clipboardRun.current += 1
			clipboardAbort.current?.abort()
		},
		[],
	)

	// The modal focuses its first control, which is the close button, so the field is focused explicitly once it is open.
	useEffect(() => {
		if (open && !clipboardSearch) inputRef.current?.focus()
	}, [open, clipboardSearch])

	useEffect(() => {
		const onKey = (event: globalThis.KeyboardEvent): void => {
			if (event.repeat || event.altKey || event.shiftKey || !(event.ctrlKey || event.metaKey)) return
			const key = event.key.toLowerCase()
			if (key === "k") {
				event.preventDefault()
				if (clipboardSearch) {
					cancelClipboardSearch()
					setOpen(true)
					return
				}
				setOpen(value => !value)
				return
			}
			// Ctrl Shift I is the browser's inspector shortcut and never reaches the page in most browsers, so a shifted press is left alone above rather than answered twice.
			if (key !== "i" || !canFindUsers) return
			event.preventDefault()
			searchClipboard()
		}
		window.addEventListener("keydown", onKey)
		return () => window.removeEventListener("keydown", onKey)
	}, [canFindUsers, cancelClipboardSearch, clipboardSearch, searchClipboard])

	// Only an email address or a Slack ID is looked up, and only once typing has paused, so a name does not send a request per keystroke.
	useEffect(() => {
		if (!isUserIdentifier(term)) return
		const controller = new AbortController()
		const lookUp = async (): Promise<void> => {
			const users = (await findUsers(term, controller.signal)) ?? []
			setLookup({ query: term, users })
		}
		const timer = window.setTimeout(() => void lookUp(), 200)
		return () => {
			window.clearTimeout(timer)
			controller.abort()
		}
	}, [term])

	const person = lookup?.query === term ? exactUser(term, lookup.users) : undefined
	const entries = paletteEntries(groups, query, person)
	const current = Math.min(active, Math.max(entries.length - 1, 0))

	const go = (entry: AdminPaletteEntry | undefined): void => {
		if (!entry) return
		close()
		if (entry.hard) {
			window.location.assign(entry.href)
			return
		}
		router.push(entry.href)
	}

	const onInputKey = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
		if (event.key === "ArrowDown") {
			event.preventDefault()
			setActive(current + 1 >= entries.length ? 0 : current + 1)
		}
		if (event.key === "ArrowUp") {
			event.preventDefault()
			setActive(current - 1 < 0 ? Math.max(entries.length - 1, 0) : current - 1)
		}
		if (event.key === "Enter") {
			event.preventDefault()
			go(entries[current])
		}
	}

	const activeId = entries.length > 0 ? `admin-palette-option-${current}` : undefined

	return (
		<>
			<button className="hl-btn hl-admin-search" onClick={() => setOpen(true)} type="button">
				Search <kbd className="hl-admin-kbd">Ctrl K</kbd>
			</button>
			<Modal onClose={close} open={open || clipboardSearch !== null} placement="top" title="Search the admin console">
				{clipboardSearch ? (
					<p className="hl-wrap-anywhere" role="status">
						{clipboardSearchMessage(clipboardSearch)}
					</p>
				) : (
					<div className="hl-stack hl-stack--tight">
						<input
							aria-activedescendant={activeId}
							aria-autocomplete="list"
							aria-controls="admin-palette-list"
							className="hl-input"
							onChange={event => {
								setQuery(event.target.value)
								setActive(0)
							}}
							onKeyDown={onInputKey}
							placeholder="Go to a page, or type a name, email or Slack ID to find a user"
							ref={inputRef}
							value={query}
						/>
						<div aria-label="Matching pages" className="hl-admin-palette-list" id="admin-palette-list" role="listbox">
							{entries.length === 0 ? <p className="hl-muted">Nothing matches.</p> : null}
							{entries.map((entry, index) => (
								<button
									aria-selected={index === current}
									className="hl-admin-palette-item"
									data-active={index === current ? "true" : undefined}
									id={`admin-palette-option-${index}`}
									key={`${entry.group}-${entry.href}`}
									onClick={() => go(entry)}
									onMouseEnter={() => setActive(index)}
									role="option"
									type="button"
								>
									<span>{entry.label}</span>
									<span className="hl-hint">{entry.group}</span>
								</button>
							))}
						</div>
					</div>
				)}
			</Modal>
		</>
	)
}
