/** Minimal GitHub REST client: repository setup and the Git Data API for one-commit pushes. */

export class GitHubError extends Error {
  constructor(status, message, code) {
    super(message)
    this.name = 'GitHubError'
    this.status = status
    this.code = code
  }
}

const README = `# DeepSeek Harness backup

This private repository is written by the **GitHub sync** plugin of DeepSeek Harness.
API keys and \`.env\` values under \`secrets/\` are encrypted with your sync passphrase.
Edit settings in DeepSeek Harness rather than here.
`

/** The only API the token is sent to. A profile patch is synced too, so it must not redirect the token. */
export const GITHUB_API = 'https://api.github.com'
/**
 * Largest blob read from the repository. Uploads are capped by maxFileBytes (5 MB by default);
 * this leaves room for another computer's larger setting while keeping a planted file from
 * filling memory, since a blob arrives base64-encoded inside one JSON response.
 */
export const MAX_BLOB_BYTES = 32 * 1024 * 1024

export class GitHub {
  constructor({ token, apiBase = GITHUB_API, timeoutMs = 30_000, signal, maxBlobBytes = MAX_BLOB_BYTES }) {
    this.token = token
    this.apiBase = apiBase.replace(/\/+$/u, '')
    this.timeoutMs = timeoutMs
    this.signal = signal
    this.maxBlobBytes = maxBlobBytes
    /** Blob sizes from the last tree read, so an oversized blob is refused before it is downloaded. */
    this.sizes = new Map()
  }

  async request(method, path, body, allow = []) {
    const signals = [AbortSignal.timeout(this.timeoutMs)]
    if (this.signal !== undefined) signals.push(this.signal)
    let response
    try {
      response = await fetch(`${this.apiBase}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.token}`,
          accept: 'application/vnd.github+json',
          'x-github-api-version': '2022-11-28',
          'user-agent': 'dsh-github-sync',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.any(signals),
      })
    } catch (error) {
      if (this.signal?.aborted) throw error
      throw new GitHubError(0, `Cannot reach GitHub: ${error instanceof Error ? error.message : String(error)}`, 'network')
    }
    if (allow.includes(response.status)) return { status: response.status, data: null }
    const text = await response.text()
    let data = null
    try { data = text === '' ? null : JSON.parse(text) } catch { /* keep text */ }
    if (!response.ok) {
      const message = typeof data?.message === 'string' ? data.message : text.slice(0, 200)
      const code = response.status === 401 ? 'bad-token'
        : response.status === 403 && /rate limit/iu.test(message) ? 'rate-limit'
          : response.status === 403 || response.status === 404 ? 'forbidden' : 'http'
      throw new GitHubError(response.status, `GitHub ${response.status}: ${message}`, code)
    }
    return { status: response.status, data }
  }

  repoPath(repo) {
    return `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`
  }

  async user() {
    return (await this.request('GET', '/user')).data
  }

  /** The repository, or null when it does not exist or the token cannot see it. */
  async repo(repo) {
    return (await this.request('GET', this.repoPath(repo), undefined, [404])).data
  }

  async createRepo(name) {
    return (await this.request('POST', '/user/repos', {
      name, private: true, auto_init: true, description: 'DeepSeek Harness settings backup (dsh-github-sync)',
    })).data
  }

  /** The branch head commit, or null for an empty repository or a missing branch. */
  async head(repo) {
    const { data } = await this.request('GET', `${this.repoPath(repo)}/git/ref/heads/${encodeURIComponent(repo.branch)}`, undefined, [404, 409])
    return data === null ? null : data.object.sha
  }

  /** Give an empty repository its first commit, so the Git Data API accepts writes. */
  async initialize(repo) {
    await this.request('PUT', `${this.repoPath(repo)}/contents/README.md`, {
      message: 'Initialize DeepSeek Harness backup', content: Buffer.from(README, 'utf8').toString('base64'), branch: repo.branch,
    })
  }

  async commit(repo, sha) {
    return (await this.request('GET', `${this.repoPath(repo)}/git/commits/${sha}`)).data
  }

  /** Every blob in a tree, recursively, as path to { sha, mode }. */
  async tree(repo, sha) {
    const { data } = await this.request('GET', `${this.repoPath(repo)}/git/trees/${sha}?recursive=1`)
    if (data.truncated === true) throw new GitHubError(0, 'The backup repository has too many files to read in one request.', 'too-large')
    const entries = new Map()
    for (const entry of data.tree) {
      if (entry.type !== 'blob') continue
      entries.set(entry.path, { sha: entry.sha, mode: entry.mode })
      if (Number.isFinite(entry.size)) this.sizes.set(entry.sha, entry.size)
    }
    return entries
  }

  async blob(repo, sha) {
    const known = this.sizes.get(sha)
    if (known !== undefined && known > this.maxBlobBytes) {
      throw new GitHubError(0, `A file in the backup repository is too large to read (${known} bytes).`, 'too-large')
    }
    const { data } = await this.request('GET', `${this.repoPath(repo)}/git/blobs/${sha}`)
    const bytes = Buffer.from(String(data?.content ?? ''), data?.encoding === 'base64' ? 'base64' : 'utf8')
    if (bytes.length > this.maxBlobBytes) throw new GitHubError(0, `A file in the backup repository is too large to read (${bytes.length} bytes).`, 'too-large')
    return bytes
  }

  async createBlob(repo, bytes) {
    return (await this.request('POST', `${this.repoPath(repo)}/git/blobs`, { content: bytes.toString('base64'), encoding: 'base64' })).data.sha
  }

  async createTree(repo, baseTree, entries) {
    return (await this.request('POST', `${this.repoPath(repo)}/git/trees`, { base_tree: baseTree, tree: entries })).data.sha
  }

  async createCommit(repo, message, tree, parents) {
    return (await this.request('POST', `${this.repoPath(repo)}/git/commits`, { message, tree, parents })).data.sha
  }

  /** Move the branch; a 422 means another machine pushed first. */
  async updateRef(repo, sha) {
    try {
      await this.request('PATCH', `${this.repoPath(repo)}/git/refs/heads/${encodeURIComponent(repo.branch)}`, { sha, force: false })
    } catch (error) {
      if (error instanceof GitHubError && error.status === 422) throw new GitHubError(422, 'GitHub changed during the sync.', 'moved')
      throw error
    }
  }
}
