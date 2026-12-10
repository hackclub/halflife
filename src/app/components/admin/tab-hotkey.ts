/** The digit each tab answers to, in tab order – 1 to 9, then 0 for the tenth, because a keyboard has ten digit keys and none of them prints 10. */
const TAB_HOTKEY_DIGITS = "1234567890"

/** The digit a tab shows and answers to, or undefined past the tenth tab, which has no digit left to give it. */
export const tabHotkey = (index: number): string | undefined =>
	index >= 0 && index < TAB_HOTKEY_DIGITS.length ? TAB_HOTKEY_DIGITS[index] : undefined

/** The shortcut a tab advertises to assistive tech, or undefined when the tab has no digit to answer to. */
export const tabHotkeyShortcut = (index: number): string | undefined => {
	const hotkey = tabHotkey(index)
	return hotkey === undefined ? undefined : `Alt+${hotkey}`
}

/**
 * The tab index a pressed digit key asks for. The digit the key typed answers first, and only a key that types no digit falls back to its physical position, so Option+digit on a Mac still reaches the tab its chip names.
 */
export const tabHotkeyIndex = (key: string, code: string): number | undefined => {
	const typed = /^[0-9]$/.test(key) ? TAB_HOTKEY_DIGITS.indexOf(key) : -1
	if (typed !== -1) return typed
	const physical = /^Digit[0-9]$/.test(code) ? TAB_HOTKEY_DIGITS.indexOf(code.slice(5)) : -1
	return physical === -1 ? undefined : physical
}
