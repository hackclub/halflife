import type { Route } from "next"
import Link from "next/link"
import { TabHotkey } from "./TabHotkey"
import { tabHotkeyShortcut } from "./tab-hotkey"

interface AdminTab {
	id: string
	label: string
}

/**
 * The admin console's tab bar: one chip per tab, the current one marked, each with its Alt-digit hotkey cap.
 *
 * Every admin section kept its own copy of this markup plus a second hand-built href list for `TabKeys`, and the two drifting apart broke `[`/`]` stepping silently. Here the bar and `tabHrefs` below both derive from the same items and href function, so the stepping list cannot disagree with what is drawn. `countFor` adds a count chip where a section has figures to show beside its tabs.
 */
export function AdminTabs<T extends AdminTab>({
	countFor,
	current,
	hrefFor,
	items,
}: {
	countFor?(item: T): number | undefined
	current: string
	hrefFor(item: T): string
	items: readonly T[]
}) {
	return (
		<div className="hl-tabs">
			{items.map((item, index) => {
				const count = countFor?.(item)
				return (
					<Link
						aria-current={item.id === current || undefined}
						aria-keyshortcuts={tabHotkeyShortcut(index)}
						className="hl-chip"
						// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the caller's href function already produced a route (each page's own `tabHref`); the checker cannot verify that through a callback, so the assertion lives here, once
						href={hrefFor(item) as Route}
						key={item.id}
					>
						{item.label}
						{count === undefined ? null : (
							<>
								{" "}
								<span className="hl-count">{count}</span>
							</>
						)}
						<TabHotkey index={index} />
					</Link>
				)
			})}
		</div>
	)
}

/** The `TabKeys` href list for a tab bar: the same items through the same href function `AdminTabs` draws, in the same order. */
export function tabHrefs<T extends AdminTab>(items: readonly T[], hrefFor: (item: T) => string): string[] {
	return items.map(item => hrefFor(item))
}
