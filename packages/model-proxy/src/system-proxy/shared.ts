/** One OS proxy discovery result before it becomes an environment lookup. */
export interface OsProxy {
  httpProxy?: string
  httpsProxy?: string
  noProxy?: string
  warnings: string[]
}

/** An empty direct result with the given warnings. */
export function directProxy(warnings: string[]): OsProxy {
  return { warnings }
}

/** True when a bypass entry is CIDR notation the host matcher ignores. */
export function isCidrEntry(entry: string): boolean {
  return /^(?:\d{1,3}\.){0,3}\d{1,3}\/\d{1,3}$/.test(entry)
    || /^[0-9a-fA-F:.]+\/\d{1,3}$/.test(entry)
}

/**
 * Build `http://host:port`, bracketing IPv6 hosts.
 * Returns undefined when the host or port cannot be used.
 */
export function proxyUrlFromHostPort(host: string, portText: string | undefined): string | undefined {
  const trimmedHost = host.trim()
  if (trimmedHost === '' || portText === undefined) return undefined
  const port = Number(portText.trim())
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return undefined
  if (trimmedHost.includes('@')) {
    return acceptedHttpUrl(`http://${trimmedHost}:${String(port)}`)
  }
  const literal = trimmedHost.startsWith('[')
    ? trimmedHost
    : trimmedHost.includes(':') ? `[${trimmedHost}]` : trimmedHost
  return acceptedHttpUrl(`http://${literal}:${String(port)}`)
}

/** Accept an absolute `http:` or `https:` URL with a hostname. */
export function acceptedHttpUrl(value: string): string | undefined {
  try {
    const parsed = new URL(value)
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.hostname === '') return undefined
    if (parsed.port === '0') return undefined
    return value
  } catch {
    return undefined
  }
}

/** Split a bypass list on commas or whitespace and drop empty tokens. */
export function splitBypass(value: string | undefined): string[] {
  if (value === undefined || value.trim() === '') return []
  return value.split(/[,\s]+/).map((entry) => entry.trim()).filter((entry) => entry !== '')
}

/** Join bypass tokens, warning once when CIDR entries are present. */
export function bypassList(entries: readonly string[], label: string): { noProxy?: string, warnings: string[] } {
  const warnings: string[] = []
  const cidr = entries.filter((entry) => isCidrEntry(entry))
  if (cidr.length > 0) {
    warnings.push(`${label} contains CIDR entries that bypass matching ignores: ${cidr.join(', ')}.`)
  }
  return {
    ...entries.length === 0 ? {} : { noProxy: entries.join(',') },
    warnings,
  }
}
