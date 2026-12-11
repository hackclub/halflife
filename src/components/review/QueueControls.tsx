"use client"

import type { ReviewOption } from "@/lib/review-platform/types"

/**
 * The controls both queues share – a facet picker, the search box and the labelled tab groups – spelled once so the two screens cannot drift in look or behaviour.
 */

/** A picker over one facet: "all" plus each option with its count. */
export function QueueFacetSelect({
	all,
	label,
	onChange,
	options,
	value,
}: {
	all: string
	label: string
	onChange(value: string): void
	options: ReviewOption[]
	value: string
}) {
	return (
		<select
			aria-label={label}
			className="field__select"
			onChange={e => onChange(e.target.value)}
			style={{ width: "auto" }}
			value={value}
		>
			<option value="">{all}</option>
			{options.map(option => (
				<option key={option.value} value={option.value}>
					{option.label} ({option.count})
				</option>
			))}
		</select>
	)
}

/** The queue search box: submitting hands the trimmed query to the caller's filter setter. `resetKey` re-seeds the uncontrolled input when the server-rendered query changes. */
export function QueueSearch({
	defaultValue,
	label,
	onSearch,
	placeholder,
	resetKey,
}: {
	defaultValue: string
	label: string
	onSearch(q: string): void
	placeholder: string
	resetKey: string
}) {
	return (
		<form
			className="mb-[var(--space-2)]"
			key={resetKey}
			onSubmit={e => {
				e.preventDefault()
				const q = new FormData(e.currentTarget).get("q")
				onSearch(typeof q === "string" ? q.trim() : "")
			}}
		>
			<input
				aria-label={label}
				className="field__input"
				defaultValue={defaultValue}
				name="q"
				placeholder={placeholder}
				type="search"
			/>
		</form>
	)
}

/** One labelled group of toggle tabs, optionally with counts beside the labels. */
export function FilterTabs<T extends string>({
	ariaLabel,
	label,
	onPick,
	options,
	value,
}: {
	ariaLabel: string
	label: string
	onPick(value: T): void
	options: readonly { count?: number; label: string; value: T }[]
	value: T
}) {
	return (
		<fieldset aria-label={ariaLabel} className="tabs queue-filters__group" style={{ padding: 0 }}>
			<span className="field__label">{label}</span>
			{options.map(option => (
				<button
					aria-pressed={value === option.value}
					className={value === option.value ? "tabs__tab is-active" : "tabs__tab"}
					key={option.value}
					onClick={() => onPick(option.value)}
					type="button"
				>
					{option.label}
					{option.count === undefined ? null : ` (${option.count})`}
				</button>
			))}
		</fieldset>
	)
}
