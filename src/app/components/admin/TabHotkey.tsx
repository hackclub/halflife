import { tabHotkey } from "./tab-hotkey"

interface Props {
	index: number
}

/** A tab's hotkey cap, drawn in the server markup and revealed while Alt is held; a tab past the tenth has no digit, so it draws nothing. */
export function TabHotkey({ index }: Props) {
	const hotkey = tabHotkey(index)
	if (hotkey === undefined) return null
	return <kbd className="hl-hotkey hl-tab-key">{hotkey}</kbd>
}
