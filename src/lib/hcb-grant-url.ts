/** HCB's card grant ids carry a `cdg_` prefix; Half Life stores and compares the bare hashid. */
export const bareGrantId = (id: string): string => id.replace(/^cdg_/, "")

/**
 * The full `cdg_…` id HCB addresses a grant by: the spend, owner and top-up calls all take it, as the HCB spec gives it. The bare hashid returned 404 on the owner read in production.
 *
 * Strips first, so a full id handed in by mistake can never double the prefix into `cdg_cdg_…`.
 */
export const fullGrantId = (id: string): string => `cdg_${bareGrantId(id)}`

/**
 * The public page for an HCB card grant. HCB stores the grant's id with a `cdg_` prefix, but its page is addressed by the id without that prefix.
 */
export function hcbGrantUrl(id: string): string {
	return `https://hcb.hackclub.com/grants/${bareGrantId(id)}`
}
