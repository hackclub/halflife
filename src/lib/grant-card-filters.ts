/**
 * The issued cards tab's URL filters, read as values the query can use.
 *
 * Kept apart from the query so the parsing is pure: a hand-edited URL is a page that shows the unfiltered list, never a server error.
 */

/**
 * The design choice in the URL as the query reads it: `approved` keeps cards on approved designs and `unapproved`
 * keeps the ones an un-approval left live. Anything else is no design filter at all.
 */
export const issuedDesignApprovedFrom = (value: string | undefined): boolean | undefined =>
	value === "approved" ? true : value === "unapproved" ? false : undefined
