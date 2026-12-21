import type { Metadata, Viewport } from "next"
import { SketchDefs } from "@/components/platform/art"
import { platformFontVariables } from "@/components/platform/fonts"
import "../(platform)/globals.css"
import "../(platform)/ops.css"

export const metadata: Metadata = {
	// The sign-in and consent screens for an MCP client. They answer one request and are not for indexing.
	robots: { follow: false, index: false },
	title: "Connect an app · Half Life",
}

export const viewport: Viewport = {
	initialScale: 1,
	themeColor: "#fcf7f7",
	viewportFit: "cover",
	width: "device-width",
}

/**
 * A root layout for the OAuth screens an MCP client sends a browser to.
 *
 * Separate from (platform) because the sign-in step is reached before any session exists, so it must not sit under the layout that enforces one. It uses the platform's stylesheet and fonts so the screens match the staff console they lead into.
 */
export default function McpLayout({ children }: Readonly<{ children: React.ReactNode }>) {
	return (
		<html className={platformFontVariables} lang="en">
			<body data-world="platform">
				<SketchDefs />
				<div className="ops-root">{children}</div>
			</body>
		</html>
	)
}
