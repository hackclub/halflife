// Where a repository's files live. A GitHub repository is `owner/name`; any other host leads with
// its domain, as in `gitlab.com/group/project` or `codeberg.org/owner/name`.
export interface RepoHost {
  site: string
  prefix: string
  raw(sha: string, path: string): string
  media(sha: string, path: string): string
  blob(sha: string, path: string): string
  tree(sha: string, path: string): string
  fileLink: RegExp
}

function encodePath(path: string) {
  return path.split('/').map(encodeURIComponent).join('/')
}

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function repoHost(repo: string): RepoHost {
  const [domain, ...rest] = repo.split('/')
  const path = rest.join('/')

  if (domain === 'gitlab.com') {
    const raw = (sha: string, file: string) =>
      `https://gitlab.com/api/v4/projects/${encodeURIComponent(path)}/repository/files/${encodeURIComponent(file)}/raw?ref=${encodeURIComponent(sha)}`
    return {
      site: 'GitLab',
      prefix: 'gl',
      raw,
      media: (sha, file) => `${raw(sha, file)}&lfs=true`,
      blob: (sha, file) => `https://gitlab.com/${path}/-/blob/${sha}/${encodePath(file)}`,
      tree: (sha, file) => `https://gitlab.com/${path}/-/tree/${sha}${file ? `/${encodePath(file)}` : ''}`,
      fileLink: new RegExp(`^https?://gitlab\\.com/${escapeRegExp(path)}/-/(?:blob|tree|raw)/[^/]+/([^?#]+)`, 'i'),
    }
  }

  if (domain === 'codeberg.org') {
    const api = `https://codeberg.org/api/v1/repos/${path}`
    const web = (sha: string, file: string) => `https://codeberg.org/${path}/src/commit/${sha}/${encodePath(file)}`
    return {
      site: 'Codeberg',
      prefix: 'cb',
      raw: (sha, file) => `${api}/raw/${sha}/${encodePath(file)}`,
      media: (sha, file) => `${api}/media/${sha}/${encodePath(file)}`,
      blob: web,
      tree: web,
      fileLink: new RegExp(
        `^https?://codeberg\\.org/${escapeRegExp(path)}/(?:src|raw|media)/(?:commit|branch|tag)/[^/]+/([^?#]+)`,
        'i',
      ),
    }
  }

  return {
    site: 'GitHub',
    prefix: 'gh',
    raw: (sha, file) => `https://raw.githubusercontent.com/${repo}/${sha}/${encodePath(file)}`,
    media: (sha, file) => `https://media.githubusercontent.com/media/${repo}/${sha}/${encodePath(file)}`,
    blob: (sha, file) => `https://github.com/${repo}/blob/${sha}/${encodePath(file)}`,
    tree: (sha, file) => `https://github.com/${repo}/tree/${sha}${file ? `/${encodePath(file)}` : ''}`,
    fileLink: new RegExp(`^https?://github\\.com/${escapeRegExp(repo)}/(?:blob|tree|raw)/[^/]+/([^?#]+)`, 'i'),
  }
}
