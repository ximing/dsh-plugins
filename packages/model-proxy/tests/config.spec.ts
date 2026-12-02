import { describe, expect, it } from 'vitest'
import { Config, redactProxyUrl, redactSecrets, resolveManualProxy } from '../src/config.ts'
import { validateManualProxyUrl } from '../src/shared/validate.ts'

interface FieldSchema {
  meta?: { volatile?: boolean, description?: unknown }
}

function fields(): Record<string, FieldSchema> {
  const schema = Config as unknown as { dict?: Record<string, FieldSchema> }
  return schema.dict ?? {}
}

describe('Config schema', () => {
  it('defaults mode to system and wraps every leaf in a volatile reference', () => {
    const parsed = Config({})
    expect(parsed.mode.get()).toBe('system')
    for (const key of ['proxyUrl', 'httpProxy', 'httpsProxy', 'allProxy', 'noProxy'] as const) {
      expect(parsed[key].get()).toBeUndefined()
      expect(typeof parsed[key].get).toBe('function')
    }
    expect(parsed.allowH2.get()).toBeUndefined()
    for (const key of ['mode', 'proxyUrl', 'httpProxy', 'httpsProxy', 'allProxy', 'noProxy', 'allowH2']) {
      expect(fields()[key]?.meta?.volatile).toBe(true)
    }
  })

  it('parses a manual snapshot and keeps locale descriptions', () => {
    const parsed = Config({
      mode: 'manual',
      proxyUrl: 'http://proxy.example:8080',
      allowH2: false,
    })
    expect(parsed.mode.get()).toBe('manual')
    expect(parsed.proxyUrl.get()).toBe('http://proxy.example:8080')
    expect(parsed.allowH2.get()).toBe(false)
    const described = JSON.stringify(fields().mode?.meta?.description ?? '')
    expect(described).toContain('代理模式')
    expect(described.toLowerCase()).toContain('proxy mode')
  })

  it('rejects an unknown mode and still accepts stale manual URLs in other modes', () => {
    expect(() => Config({ mode: 'off' })).toThrow()
    const parsed = Config({ mode: 'none', proxyUrl: 'socks5://user:secret@127.0.0.1:1080' })
    expect(parsed.mode.get()).toBe('none')
    expect(parsed.proxyUrl.get()).toContain('secret')
  })
})

describe('resolveManualProxy', () => {
  it('accepts http and https URLs, including userinfo', () => {
    expect(resolveManualProxy({ proxyUrl: 'http://proxy.example:8080' })).toEqual({
      httpProxy: 'http://proxy.example:8080',
      httpsProxy: 'http://proxy.example:8080',
    })
    expect(resolveManualProxy({
      proxyUrl: 'http://fallback.example:1',
      httpProxy: ' http://user:secret@http-proxy.example:8080 ',
      httpsProxy: 'https://secure-proxy.example:8443',
      allProxy: 'http://all.example:9',
      noProxy: ' example.com ',
    })).toEqual({
      httpProxy: 'http://user:secret@http-proxy.example:8080',
      httpsProxy: 'https://secure-proxy.example:8443',
      allProxy: 'http://all.example:9',
      noProxy: 'example.com',
    })
  })

  it('uses proxyUrl only as the fallback for an empty scheme', () => {
    expect(resolveManualProxy({ proxyUrl: 'http://both.example:8080', httpProxy: 'http://only-http.example:8080' })).toEqual({
      httpProxy: 'http://only-http.example:8080',
      httpsProxy: 'http://both.example:8080',
    })
    expect(resolveManualProxy({ allProxy: 'http://all.example:8080' })).toEqual({
      allProxy: 'http://all.example:8080',
    })
  })

  it('fails when manual mode has no URL', () => {
    expect(() => resolveManualProxy({})).toThrow(/proxyUrl, httpProxy, httpsProxy, or allProxy/)
    expect(() => resolveManualProxy({ proxyUrl: '   ', noProxy: 'localhost' })).toThrow(/proxyUrl, httpProxy, httpsProxy, or allProxy/)
  })

  it('fails loudly for socks, pac, malformed, and empty-host URLs', () => {
    expect(() => resolveManualProxy({ proxyUrl: 'socks5://127.0.0.1:1080' })).toThrow(/socks5:/)
    expect(() => resolveManualProxy({ httpProxy: 'socks://user:secret@10.0.0.1:1080' })).toThrow(/SOCKS/)
    expect(() => resolveManualProxy({ proxyUrl: 'pac:http://example.com/proxy.pac' })).toThrow(/not supported/)
    expect(() => resolveManualProxy({ proxyUrl: 'not a url' })).toThrow(/not a valid URL/)
    expect(() => resolveManualProxy({ httpsProxy: 'http://' })).toThrow()
    expect(() => resolveManualProxy({
      proxyUrl: 'socks5://127.0.0.1:1080',
      httpProxy: 'http://good.example:8080',
    })).toThrow(/socks5:/)
  })

  it('rejects an http or https URL whose path is a PAC file', () => {
    expect(() => resolveManualProxy({ proxyUrl: 'http://example.com/proxy.pac' })).toThrow(/PAC/)
    expect(() => resolveManualProxy({ httpsProxy: 'https://example.com/wpad.PAC' })).toThrow(/PAC/)
    expect(() => resolveManualProxy({ proxyUrl: 'http://user:s3cret@example.com/proxy.pac' })).toThrow(/PAC/)
    try {
      resolveManualProxy({ proxyUrl: 'http://user:s3cret@example.com/proxy.pac' })
    } catch (error) {
      expect((error as Error).message).not.toContain('s3cret')
    }
    expect(resolveManualProxy({ proxyUrl: 'http://example.com:8080/not-pac' }).httpProxy).toBe('http://example.com:8080/not-pac')
  })

  it('does not include the password in a rejection', () => {
    expect(() => resolveManualProxy({ proxyUrl: 'socks5://user:s3cret@proxy.example:1080' })).toThrow(/SOCKS/)
    try {
      resolveManualProxy({ proxyUrl: 'socks5://user:s3cret@proxy.example:1080' })
    } catch (error) {
      expect(error).toBeInstanceOf(Error)
      expect((error as Error).message).not.toContain('s3cret')
      expect((error as Error).message).toContain('***')
    }
  })
})

describe('redactProxyUrl', () => {
  it('strips userinfo and leaves credential-free URLs unchanged', () => {
    expect(redactProxyUrl('http://user:secret@proxy.example:8080')).toBe('http://***@proxy.example:8080')
    expect(redactProxyUrl('https://user@proxy.example/path')).toBe('https://***@proxy.example/path')
    expect(redactProxyUrl('http://proxy.example:8080')).toBe('http://proxy.example:8080')
    expect(redactProxyUrl('http://user:secret@[2001:db8::1]:8080')).toBe('http://***@[2001:db8::1]:8080')
    expect(redactProxyUrl('socks5://user:secret@host:1080')).toBe('socks5://***@host:1080')
    expect(redactProxyUrl('http://:s3cret@host:8080')).toBe('http://***@host:8080')
    expect(redactProxyUrl('http://alice@host:8080')).toBe('http://***@host:8080')
    expect(redactProxyUrl('http://user:s%65cret@host:8080')).toBe('http://***@host:8080')
    expect(redactProxyUrl('http://user:s%65cret@host:8080')).not.toContain('s%65cret')
  })

  it('scrubs malformed and schemeless authorities', () => {
    expect(redactProxyUrl('user:secret@host:bad')).toBe('***@host:bad')
    expect(redactProxyUrl('user:secret@host:8080')).toBe('***@host:8080')
    expect(redactProxyUrl('http://user:sec ret@host:bad')).toBe('http://***@host:bad')
    expect(redactProxyUrl('http://user:sec,ret@host:bad')).toBe('http://***@host:bad')
    expect(redactProxyUrl('http://user:sec;ret@host:bad')).toBe('http://***@host:bad')
    expect(redactSecrets('ignored http://user:sec,ret@host:bad next')).toBe('ignored http://***@host:bad next')
    expect(redactSecrets('ignored http://user:sec;ret@host:bad next')).not.toContain('sec;ret')
    expect(redactSecrets('ignored http://user:sec ret@host:bad next')).not.toContain('sec ret')
    expect(redactSecrets('bad user:secret@host:8080 end')).toBe('bad ***@host:8080 end')
    expect(redactSecrets('http://user:sec)ret@host:bad')).not.toContain('sec)ret')
  })

  it('redacts userinfo through the last @ in the authority', () => {
    expect(redactSecrets('http://user:sec@ret@host:8080')).toBe('http://***@host:8080')
    expect(redactSecrets('http://u:sec@ret@host:bad')).toBe('http://***@host:bad')
    expect(redactProxyUrl('http://u:sec@ret@host:bad')).toBe('http://***@host:bad')
    expect(redactSecrets('u:sec@ret@host:bad')).toBe('***@host:bad')
  })

  it('redacts malformed credentials that contain /, ?, or # before @', () => {
    const leaked = ['user:sec', 'sec/ret', 'sec?ret', 'sec#ret']
    const cases = [
      ['http://user:sec/ret@proxy.test:8080', 'http://***@proxy.test:8080'],
      ['http://user:sec?ret@proxy.test:8080', 'http://***@proxy.test:8080'],
      ['http://user:sec#ret@proxy.test:8080', 'http://***@proxy.test:8080'],
      ['user:sec/ret@proxy.test:8080', '***@proxy.test:8080'],
      ['user:sec?ret@proxy.test:8080', '***@proxy.test:8080'],
      ['user:sec#ret@proxy.test:8080', '***@proxy.test:8080'],
      ['http://user:8080/sec@proxy.test:8080', 'http://***@proxy.test:8080'],
    ] as const
    for (const [input, expected] of cases) {
      expect(redactProxyUrl(input)).toBe(expected)
      expect(redactSecrets(input)).not.toContain('user:sec')
      for (const token of leaked) {
        expect(redactProxyUrl(input)).not.toContain(token)
        if (!input.startsWith('http://user:8080/')) expect(redactSecrets(input)).not.toContain(token)
      }
    }
    expect(redactSecrets('http://user:sec/ret@proxy.test:8080')).toBe('http://***@proxy.test:8080')
    expect(redactSecrets('http://user:sec?ret@proxy.test:8080')).toBe('http://***@proxy.test:8080')
    expect(redactSecrets('http://user:sec#ret@proxy.test:8080')).toBe('http://***@proxy.test:8080')
    expect(redactSecrets('user:sec/ret@proxy.test:8080')).toBe('***@proxy.test:8080')
    expect(redactSecrets('see https://example.com/users/@alice and http://user:sec/ret@proxy.test:8080 end')).toBe(
      'see https://example.com/users/@alice and http://***@proxy.test:8080 end',
    )
    expect(redactProxyUrl('https://example.com/users/@alice')).toBe('https://example.com/users/@alice')
    expect(redactProxyUrl('https://example.com/@dsh-mod/model-proxy')).toBe('https://example.com/@dsh-mod/model-proxy')
    expect(redactSecrets('https://example.com/users/@alice')).toBe('https://example.com/users/@alice')
    expect(redactSecrets('https://example.com/@dsh-mod/model-proxy')).toBe('https://example.com/@dsh-mod/model-proxy')
    expect(redactProxyUrl('http://127.0.0.1:7890')).toBe('http://127.0.0.1:7890')
    expect(redactProxyUrl('http://127.0.0.1:7890/@alice')).toBe('http://127.0.0.1:7890/@alice')
    expect(redactSecrets('contact alice@example.com please')).toBe('contact alice@example.com please')

    for (const input of ['http://user:sec/ret@proxy.test:8080', 'http://user:sec?ret@proxy.test:8080', 'http://user:sec#ret@proxy.test:8080']) {
      const message = validateManualProxyUrl(input, 'proxyUrl')
      expect(message).toContain('http://***@proxy.test:8080')
      expect(message).not.toContain('user:sec')
      expect(() => resolveManualProxy({ proxyUrl: input })).toThrow(/not a valid URL/)
      try {
        resolveManualProxy({ proxyUrl: input })
      } catch (error) {
        expect((error as Error).message).toContain('http://***@proxy.test:8080')
        expect((error as Error).message).not.toContain('user:sec')
        expect((error as Error).message).not.toContain('sec/ret')
        expect((error as Error).message).not.toContain('sec?ret')
        expect((error as Error).message).not.toContain('sec#ret')
      }
    }
  })
})
