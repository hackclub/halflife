import "server-only"
import { parseDbTimestamp } from "@/lib/time"

const SHORT_DATE: Intl.DateTimeFormatOptions = Object.freeze({
	day: "numeric",
	hour: "2-digit",
	minute: "2-digit",
	month: "short",
	year: "numeric",
})

export const shortStamp = (at: string): string => parseDbTimestamp(at).toLocaleString("en-US", SHORT_DATE)
