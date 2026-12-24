<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Code style guidelines

- Replace em-dashes (—) with en-dashes (–) in text or comments
	- Use em-dashes only as an explicit empty placeholder value
- Replace en-dashes (–) with hyphens (-) in numerical or temporal ranges

## JS

- Use tabs for indentation
- Prefer double quotes over single quotes for strings
- Prefer string interpolation over concatenation
- Omit semicolons for separating statements
	- If required, for example where a statement starts with a parenthesis, see if it can be split up with a constant declaration
	- If a IIFE is needed, use `void` instead of a semicolon
- Blocks or conditionals with 1 statement should omit braces
	- This includes nested blocks, like `if (x) for (const y of z) ...`
- Arrow functions with only a single return expression should omit braces and the return keyword
- Function declarations should use arrow functions if they have only a single return expression, and standard function declarations otherwise, except if they're UI components
	- This also applies for top-level functions
	- Use `const` to declare arrow function variables
	- UI components should always be standard function declarations, even when they only return JSX
- Use guard statements to reduce nesting everywhere possible
	- Do this in functions with `return`, and in loops with `continue`
- Prefer `for (const x of y) ...` over `y.forEach(x => ...)`
- Prefer `const` over `let`
	- Avoid `var`
- Use `===` and `!==` over `==` and `!=`
- Use Object.freeze() to make objects immutable where possible
- Use `void` before function calls that return promises to be discarded, or before IIFEs rather than semicolons
- Declare only 1 variable per declaration statement, avoid `const x = 1, y = 2, z = 3`
- When making large functions that return objects with many functions, consider if this would be more natural as a class with methods instead

None of this should conflict with the formatting or linting rules of Biome or oxlint.

## TS

- Use return types on functions
- Avoid `any` types
- Prefer union types over enums
- Prefer `interface` over `type` for object types
- Always use object types with indexers over Record types, for example prefer `{ [_: string]: string }` over `Record<string, string>`

## CSS

- Avoid `!important` where possible
	- Avoid the equivalent `!` suffix in Tailwind classes
- Avoid margins where possible
	- Replace with padding or gaps where spacing is needed
	- Replace with flex or grid for centreing
	- If needing negative margins for funky tricks, OK
- Use canonical Tailwind classes like `w-36` instead of `w-[9rem]`
- In the rare case where something is more concise in standard CSS than in Tailwind, write it in standard CSS

## Markdown

- Single * for italics, double ** for bold
- Use `#` for headings, not `=` or `-` underlines
- Use fenced code blocks with language identifiers instead of indented code blocks
- Do not hard-wrap. Never split a sentence or a paragraph over multiple lines

## Comments

- Do not hard-wrap. Never split a sentence over multiple lines
	- If the new line is after a semicolon or is a new sentence, OK

## Product copy

- Parts money is only for parts. When a grant card is handed back, the part not spent is paid as coins, counted as the lower of the tier's grant and the approved grant, less what was spent (top-ups do not count), and only for a project with a tier that did not decline its grant. A card converted to a reimbursement earns no coins. Coins a maker paid for a top-up come back when that card is returned or cancelled by staff: one per whole dollar left on it, up to what they paid. The $3 margin between the two is never paid as coins. A prize card gives back only those top-up coins, by the same rule and whoever cancels it; what the order cost is not paid as coins. Money Printing Legion withdraws from a card counts as spent, never as left over. Coins otherwise come only from approved hours past a tier's funded block. Staff can swap a returned design card's coins back for a new tracked grant of up to what was left (`lib/grant-card-swap`): spent money is never sent again, and the new card's unspent part is paid as coins if it comes back. Staff can likewise send a converted card's money again, up to what was on it, after deleting its reimbursement report on HCB by hand (HCB's API has no reimbursement endpoints).
- A rejected project can be wiped by its maker. Its passed design week then reopens for a new project until the design deadline (`lib/project-reopen`): the new project's extension is set to that deadline, so journaling and Submit open on it. The trail shows New project only while no project holds the week. No other passed week reopens; only an admin extension does, and a journal on a passed week is otherwise frozen.

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
