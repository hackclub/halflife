import { oauthProviderAuthServerMetadata } from "@better-auth/oauth-provider"
import { auth } from "@/lib/auth"

/** RFC 8414 metadata for the sign-in server. Served here because it sits outside `/api/auth`, where the auth handler lives. */
export const GET = oauthProviderAuthServerMetadata(auth)
