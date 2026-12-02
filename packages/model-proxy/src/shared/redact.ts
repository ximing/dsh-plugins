/**
 * Pure credential redaction shared by the Host and the browser panel.
 * No Node built-ins and no Schemastery: the client bundle inlines this file.
 */

/**
 * Replace credential userinfo with `***@`.
 * Valid URLs go through the URL parser and keep an `@` that belongs only to the
 * path or query. Malformed text is scrubbed too, including whitespace, commas,
 * semicolons, parentheses, `/`, `?`, `#`, a schemeless `user:secret@host`
 * authority, and userinfo that itself contains `@`.
 * A proxy field is stricter: `user:8080/sec@real-host` parses, but the `@` in
 * the path is still a broken credential when the parser's host is a single label.
 */
export function redactProxyUrl(url: string): string {
  return redactText(url, true)
}

/** Redact every credential-like authority in a diagnostic sentence. */
export function redactSecrets(text: string): string {
  return redactText(text, false)
}

function redactText(text: string, proxyField: boolean): string {
  return scrubSchemeless(scrubSchemeUserinfo(text, proxyField))
}

const SCHEME_RE = /[a-z][a-z0-9+.-]*:\/\//gi

/**
 * A space before the final `@` stays inside a malformed password such as
 * `user:sec ret@host`. `/`, `?`, and `#` do too, until that `@`.
 * A successfully parsed URL is not rewritten unless it actually has userinfo
 * (or, for a proxy field, a broken single-label authority).
 */
function scrubSchemeUserinfo(text: string, proxyField: boolean): string {
  let result = ''
  let cursor = 0
  for (const match of text.matchAll(SCHEME_RE)) {
    const start = match.index ?? 0
    if (start < cursor) continue
    const scheme = match[0]
    const end = tokenEnd(text, start + scheme.length)
    result += text.slice(cursor, start)
    result += redactSchemeSpan(text.slice(start, end), proxyField)
    cursor = end
  }
  result += text.slice(cursor)
  return result
}

/** End of one scheme token. Whitespace ends it once no later `@` belongs to this password. */
function tokenEnd(text: string, from: number): number {
  for (let index = from; index < text.length; index += 1) {
    const char = text[index] ?? ''
    if (/\s/.test(char) && !laterAtBeforeNextScheme(text, index + 1)) return index
  }
  return text.length
}

/** True when a later `@` still belongs to this token, not a following `scheme://` URL. */
function laterAtBeforeNextScheme(text: string, from: number): boolean {
  for (let index = from; index < text.length; index += 1) {
    const char = text[index] ?? ''
    if (char === ':' && text.startsWith('//', index + 1)) return false
    if (char === '@') return true
  }
  return false
}

function redactSchemeSpan(span: string, proxyField: boolean): string {
  let parsed: URL | undefined
  try {
    parsed = new URL(span)
  } catch {
    parsed = undefined
  }
  if (parsed !== undefined) {
    const hasAuthority = span.slice(parsed.protocol.length).startsWith('//')
    if (!hasAuthority) return span
    if (parsed.username !== '' || parsed.password !== '') return formatRedacted(parsed)
    if (proxyField && brokenProxyAuthority(span, parsed)) return redactThroughLastAt(span)
    return span
  }
  return redactThroughLastAt(span)
}

/**
 * `http://user:8080/sec@proxy.test:8080` parses with host `user` and the real
 * host after `@`. A dotted name, an IP, or an `@` that begins the path
 * (`https://example.com/users/@alice`, `http://127.0.0.1:7890/@alice`) stays.
 */
function brokenProxyAuthority(span: string, parsed: URL): boolean {
  const tail = `${parsed.pathname}${parsed.search}${parsed.hash}`
  if (!tail.includes('@')) return false
  const body = span.slice(parsed.protocol.length + 2)
  const at = body.lastIndexOf('@')
  if (at <= 0) return false
  const beforeAt = body.slice(0, at)
  const breaker = beforeAt.search(/[/?#]/)
  if (breaker <= 0) return false
  const authority = beforeAt.slice(0, breaker)
  const residue = beforeAt.slice(breaker + 1)
  if (residue.length === 0 || !authority.includes(':')) return false
  const host = parsed.hostname
  if (host.includes('.') || host.includes(':')) return false
  return true
}

/** Replace everything between `scheme://` and the last `@` when that span looks like userinfo. */
function redactThroughLastAt(span: string): string {
  const matched = /^([a-z][a-z0-9+.-]*:\/\/)([\s\S]*)$/i.exec(span)
  if (matched === null) return span
  const scheme = matched[1] ?? ''
  const body = matched[2] ?? ''
  const at = body.lastIndexOf('@')
  if (at === -1) return span
  if (!body.slice(0, at).includes(':')) return span
  return `${scheme}***@${body.slice(at + 1)}`
}

function formatRedacted(parsed: URL): string {
  const host = parsed.hostname.startsWith('[')
    ? parsed.hostname
    : parsed.hostname.includes(':') ? `[${parsed.hostname}]` : parsed.hostname
  const port = parsed.port === '' ? '' : `:${parsed.port}`
  const suffix = parsed.pathname === '/' && parsed.search === '' && parsed.hash === ''
    ? ''
    : `${parsed.pathname}${parsed.search}${parsed.hash}`
  return `${parsed.protocol}//***@${host}${port}${suffix}`
}

/**
 * Schemeless `user:sec/ret@host`. `/`, `?`, and `#` may sit inside the userinfo.
 * A match that is still inside `scheme://...` is left to the scheme pass, so a
 * path like `https://example.com:443/users/@alice` is not treated as userinfo.
 */
function scrubSchemeless(text: string): string {
  const pattern = /(^|[^\w%+.-])([^\s"'),;]*:[^\s"'),;]*)@([^\s@/"'),;?#]+)/g
  return text.replace(pattern, (match, boundary: string, userinfo: string, host: string, offset: number) => {
    // `http://***@host` still contains a colon. That is a scheme, not userinfo.
    if (userinfo.includes('://')) return match
    if (fallsInsideScheme(text, offset + boundary.length)) return match
    return `${boundary}***@${host}`
  })
}

function fallsInsideScheme(text: string, index: number): boolean {
  const prior = text.slice(0, index)
  const scheme = prior.lastIndexOf('://')
  if (scheme < 0) return false
  return !/\s/.test(prior.slice(scheme + 3))
}
