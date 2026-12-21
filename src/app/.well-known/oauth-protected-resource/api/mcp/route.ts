/**
 * RFC 9728 metadata for the MCP endpoint, which tells a client which sign-in server to use. The MCP plugin answers this path from inside the auth handler, so the request goes through it unchanged.
 */
export { serveProtectedResourceMetadata as GET } from "../../../../../lib/mcp-auth"
