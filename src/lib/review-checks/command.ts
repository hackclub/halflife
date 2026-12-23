import "server-only"
import { execFile } from "node:child_process"
import { tmpdir } from "node:os"
import { promisify } from "node:util"

const run = promisify(execFile)

/** Run a program from the image and read what it prints. It sees none of the app's environment: it is given files makers wrote, and the secrets are no use to it. */
export async function command(
	file: string,
	args: readonly string[],
	{ env = {}, timeoutMs }: { env?: { [_: string]: string }; timeoutMs: number },
): Promise<string> {
	try {
		const { stdout } = await run(file, [...args], {
			env: { HOME: tmpdir(), NODE_ENV: "production", PATH: process.env.PATH ?? "", ...env },
			maxBuffer: 64 * 1024 * 1024,
			timeout: timeoutMs,
		})
		return stdout
	} catch (err) {
		// The error's own message carries the whole command line, addresses included.
		const code = err instanceof Error && "code" in err ? String(err.code) : "unknown"
		throw new Error(`${file} failed (${code})`, { cause: err })
	}
}
