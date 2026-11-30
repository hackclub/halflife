"use client"

import { useEffect, useState } from "react"

/** Whether the browser believes it is connected, kept current. */
export function useOnline(): boolean {
	const [online, setOnline] = useState(true)
	useEffect(() => {
		const update = (): void => setOnline(navigator.onLine)
		update()
		window.addEventListener("online", update)
		window.addEventListener("offline", update)
		return () => {
			window.removeEventListener("online", update)
			window.removeEventListener("offline", update)
		}
	}, [])
	return online
}
