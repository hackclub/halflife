import { SignInButton } from "./SignInButton"

/**
 * The sign-in step of an MCP client's connection to the Half Life staff endpoint.
 *
 * Reached with the signed authorize request in its URL. The auth client carries that request through Hack Club sign-in, and the flow then goes on to the consent page.
 */
export default function Page() {
	return (
		<main className="hl-stack mx-auto max-w-md p-8">
			<h1 className="text-2xl font-bold">Connect an MCP client</h1>
			<p>
				Sign in with Hack Club to let the app you started from use the Half Life staff tools. Only staff accounts can
				connect.
			</p>
			<SignInButton />
		</main>
	)
}
