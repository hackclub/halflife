import "server-only"

/**
 * The Doomscroller.
 *
 * Reels are not a social extra bolted on the side: the design file's checkpoint note makes an idea reel, a progress reel and a submission reel required steps of every week. That is why `Post.kind` exists and why this module is separate from journal sessions – a journal entry is evidence a reviewer reads to decide what someone is paid, a reel is something made to be watched, and the two must never be one query away from each other.
 *
 * Counts (`viewCount`, `likeCount`, `commentCount`) are denormalised onto the post and every writer updates the row and its count in the same transaction. The child rows remain the truth; the counts exist so a feed page is one query rather than three aggregates per card.
 */

export { PostKind, PostStatus } from "@/lib/enums"
export type { CommentView } from "@/lib/feed-comments"
export { addComment, deleteOwnComment, getComments } from "@/lib/feed-comments"
export type { CreatePostInput } from "@/lib/feed-engage"
export { createPost, POST_UPLOAD_FOLDER, recordView, setLike } from "@/lib/feed-engage"
export {
	autoHideComment,
	autoHidePost,
	deleteOwnPost,
	hideComment,
	hidePost,
	restoreComment,
	restorePost,
} from "@/lib/feed-moderation"
export type { PostWithAuthor } from "@/lib/feed-read"
export { getCreatorReels, getFeed } from "@/lib/feed-read"
export type { FeedAuthor, FeedItem, FeedPage } from "@/lib/feed-schema"
