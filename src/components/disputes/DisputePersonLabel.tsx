import Link from "next/link"
import type { CSSProperties, ReactNode } from "react"
import { Avatar } from "@/components/platform/Avatar"

/**
 * A person's picture, name, and (for admins, beside it) a tiny link to their admin page, in that order.
 *
 * Whether the face shows and whether the name links is the caller's call – `showAvatar` and `linkName`, each defaulting to "whenever there is an id" – because the maker never sees a reviewer's name to link, while a reviewer surface always links it. The class dressing differs per kit, so it arrives as props.
 */
export function DisputePersonLabel({
	adminLinkClassName,
	adminLinkStyle,
	avatarClassName = "mr-1.5 h-5 w-5 text-[0.65rem]",
	id,
	image,
	isAdmin = false,
	linkName,
	name,
	nameClassName,
	showAvatar,
}: {
	/** Classes for the tiny admin link beside the name. */
	adminLinkClassName?: string
	/** Inline sizing for the admin link, where the kit does it that way instead. */
	adminLinkStyle?: CSSProperties
	avatarClassName?: string
	id?: string | null
	image?: string | null
	/** Admins get the tiny admin-panel link beside the name. */
	isAdmin?: boolean
	/** Link the name to the person's profile. Defaults to linking whenever there is an id. */
	linkName?: boolean
	name: string
	nameClassName?: string
	/** Show the person's picture. Defaults to showing it whenever there is an id. */
	showAvatar?: boolean
}): ReactNode {
	const avatar =
		id && (showAvatar ?? true) ? (
			<Avatar className={avatarClassName} image={image ?? null} name={name} shape="square" />
		) : null
	const linkedName =
		id && (linkName ?? true) ? (
			<Link className={nameClassName} href={`/u/${id}`}>
				{name}
			</Link>
		) : (
			name
		)
	return (
		<>
			{avatar}
			{linkedName}
			{isAdmin && id ? (
				<Link className={adminLinkClassName} href={`/admin/users/${id}`} style={adminLinkStyle}>
					admin
				</Link>
			) : null}
		</>
	)
}
