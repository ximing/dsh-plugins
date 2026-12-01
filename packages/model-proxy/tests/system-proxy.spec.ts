import { describe, expect, it, vi } from 'vitest'
import { resolveProxyEnv, type EnvLookup } from '../src/env.ts'
import {
  discoverSystemProxy,
  execFileCommand,
  parseGnomeMode,
  parseGnomeString,
  parseGnomeStringList,
  proxyFromRegistry,
  proxyFromScutil,
  type CommandRunner,
} from '../src/system-proxy/index.ts'

function lookup(values: Record<string, string>): EnvLookup {
  return {
    get(name) {
      const value = values[name]
      return value === undefined ? undefined : { value }
    },
  }
}

function runner(stdout: string): CommandRunner {
  return vi.fn(async () => ({ stdout, stderr: '' }))
}

const SCUTIL = `
<dictionary> {
  ExceptionsList : <array> {
    0 : localhost
    1 : *.local
    2 : 192.168.0.0/16
    3 : 10.0.0.0/8
  }
  HTTPEnable : 1
  HTTPPort : 7890
  HTTPProxy : 127.0.0.1
  HTTPSEnable : 1
  HTTPSPort : 8080
  HTTPSProxy : 2001:db8::1
  ProxyAutoConfigEnable : 0
  SOCKSEnable : 1
  SOCKSPort : 1080
  SOCKSProxy : 127.0.0.1
}
`

describe('macOS scutil --proxy', () => {
  it('builds http URLs, brackets IPv6, and warns about CIDR entries', () => {
    const proxy = proxyFromScutil(SCUTIL)
    expect(proxy.httpProxy).toBe('http://127.0.0.1:7890')
    expect(proxy.httpsProxy).toBe('http://[2001:db8::1]:8080')
    expect(proxy.noProxy).toContain('localhost')
    expect(proxy.noProxy).toContain('*.local')
    expect(proxy.noProxy).toContain('192.168.0.0/16')
    expect(proxy.warnings.join('\n')).toContain('CIDR')
    expect(proxy.warnings.join('\n')).not.toContain('SOCKS')
  })

  it('warns for PAC and for a SOCKS-only configuration', () => {
    const pac = proxyFromScutil(`
      HTTPEnable : 1
      HTTPProxy : proxy.local
      HTTPPort : 8888
      HTTPSEnable : 0
      ProxyAutoConfigEnable : 1
      ProxyAutoConfigURLString : http://pac.example/proxy.pac
    `)
    expect(pac.httpProxy).toBe('http://proxy.local:8888')
    expect(pac.warnings.join('\n')).toContain('PAC')

    const socks = proxyFromScutil(`
      HTTPEnable : 0
      HTTPSEnable : 0
      SOCKSEnable : 1
      SOCKSProxy : 127.0.0.1
      SOCKSPort : 1080
    `)
    expect(socks.httpProxy).toBeUndefined()
    expect(socks.httpsProxy).toBeUndefined()
    expect(socks.warnings.join('\n')).toContain('SOCKS')
  })

  it('ignores nested scoped dictionaries and warns about simple hostnames', () => {
    const proxy = proxyFromScutil(`
<dictionary> {
  HTTPEnable : 0
  HTTPProxy : top.example
  HTTPPort : 1
  HTTPSEnable : 0
  ExcludeSimpleHostnames : 1
  ExceptionsList : <array> {
    0 : top.example
  }
  __SCOPED__ : <dictionary> {
    en0 : <dictionary> {
      HTTPEnable : 1
      HTTPProxy : scoped.example
      HTTPPort : 8080
      HTTPSEnable : 1
      HTTPSProxy : scoped.example
      HTTPSPort : 8080
      ExceptionsList : <array> {
        0 : scoped.example
      }
      Extra : <dictionary> {
        HTTPEnable : 1
        HTTPProxy : nested.example
        HTTPPort : 9
      }
    }
    en1 : <dictionary> {
      HTTPEnable : 1
      HTTPProxy : other.example
      HTTPPort : 9
    }
  }
}
`)
    expect(proxy.httpProxy).toBeUndefined()
    expect(proxy.httpsProxy).toBeUndefined()
    expect(proxy.noProxy).toBe('top.example')
    expect(proxy.noProxy).not.toContain('scoped.example')
    expect(JSON.stringify(proxy)).not.toContain('scoped.example')
    expect(JSON.stringify(proxy)).not.toContain('nested.example')
    expect(JSON.stringify(proxy)).not.toContain('other.example')
    expect(proxy.warnings.join('\n')).toContain('ExcludeSimpleHostnames')
    expect(proxy.warnings.join('\n')).toContain('dsh-http-proxy')
  })

  it('asks scutil for the proxy dictionary and survives a timeout', async () => {
    const run = runner(SCUTIL)
    const discovered = await discoverSystemProxy({ platform: 'darwin', run, launchNoProxy: 'example.com' })
    expect(run).toHaveBeenCalledWith('scutil', ['--proxy'], { timeout: 2000 })
    expect(discovered.source).toBe('os-darwin')
    expect(discovered.noProxy).toContain('example.com')
    expect(discovered.noProxy).toContain('192.168.0.0/16')

    const timedOut = Object.assign(new Error('killed'), { killed: true, signal: 'SIGTERM' })
    const failed = await discoverSystemProxy({
      platform: 'darwin',
      run: async () => { throw timedOut },
    })
    expect(failed.source).toBe('system-direct')
    expect(failed.httpProxy).toBeUndefined()
    expect(failed.warnings.join('\n')).toContain('timed out')
  })
})

describe('Windows Internet Settings', () => {
  it('parses a shared host:port, <local>, PAC, and CIDR', () => {
    const proxy = proxyFromRegistry(`
HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings
    ProxyEnable    REG_DWORD    0x1
    ProxyServer    REG_SZ    127.0.0.1:7890
    ProxyOverride    REG_SZ    localhost;<local>;10.0.0.0/8
    AutoConfigURL    REG_SZ    http://wpad.example/wpad.dat
`)
    expect(proxy.httpProxy).toBe('http://127.0.0.1:7890')
    expect(proxy.httpsProxy).toBe('http://127.0.0.1:7890')
    expect(proxy.noProxy).toContain('localhost')
    expect(proxy.noProxy).not.toContain('127.0.0.1')
    expect(proxy.noProxy).not.toContain('::1')
    expect(proxy.noProxy).toContain('10.0.0.0/8')
    expect(proxy.warnings.join('\n')).toContain('<local>')
    expect(proxy.warnings.join('\n')).toContain('dotless')
    expect(proxy.warnings.join('\n')).toContain('dsh-http-proxy')
    expect(proxy.warnings.join('\n')).not.toContain('equivalent')
    expect(proxy.warnings.join('\n')).toContain('AutoConfigURL')
    expect(proxy.warnings.join('\n')).toContain('CIDR')
  })

  it('does not treat <local> as loopback', () => {
    const proxy = proxyFromRegistry(`
    ProxyEnable    REG_DWORD    0x1
    ProxyServer    REG_SZ    10.0.0.1:8080
    ProxyOverride    REG_SZ    <local>
`)
    expect(proxy.httpProxy).toBe('http://10.0.0.1:8080')
    expect(proxy.noProxy).toBeUndefined()
    expect(proxy.warnings.join('\n')).toContain('<local>')
    expect(proxy.warnings.join('\n')).not.toContain('127.0.0.1')
    expect(proxy.warnings.join('\n')).not.toContain('localhost')
  })

  it('parses per-scheme servers and ignores socks=', () => {
    const proxy = proxyFromRegistry(`
    ProxyEnable    REG_DWORD    0x1
    ProxyServer    REG_SZ    http=10.0.0.1:8080;https=https://proxy.example:8443;socks=127.0.0.1:1080
`)
    expect(proxy.httpProxy).toBe('http://10.0.0.1:8080')
    expect(proxy.httpsProxy).toBe('https://proxy.example:8443')
    expect(proxy.warnings.join('\n')).toContain('socks')
  })

  it('stays direct when ProxyEnable is off or reg query fails', async () => {
    const disabled = proxyFromRegistry(`
    ProxyEnable    REG_DWORD    0x0
    ProxyServer    REG_SZ    127.0.0.1:7890
`)
    expect(disabled.httpProxy).toBeUndefined()
    const run = vi.fn(async () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }) })
    const failed = await discoverSystemProxy({ platform: 'win32', run })
    expect(run).toHaveBeenCalledWith(
      'reg',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
      { timeout: 2000 },
    )
    expect(failed.source).toBe('system-direct')
    expect(failed.warnings.join('\n')).toContain('not available')
  })
})

describe('Linux gsettings', () => {
  it('reads manual GNOME settings and warns on auto or a missing binary', async () => {
    expect(parseGnomeMode("'manual'\n")).toBe('manual')
    expect(parseGnomeStringList("['localhost', '127.0.0.0/8', '::1']\n")).toEqual(['localhost', '127.0.0.0/8', '::1'])
    const responses: Record<string, string> = {
      'org.gnome.system.proxy mode': "'manual'\n",
      'org.gnome.system.proxy.http host': "'proxy.internal'\n",
      'org.gnome.system.proxy.http port': '8080\n',
      'org.gnome.system.proxy.https host': "'proxy.internal'\n",
      'org.gnome.system.proxy.https port': 'uint32 8443\n',
      'org.gnome.system.proxy ignore-hosts': "['localhost', '10.0.0.0/8']\n",
      'org.gnome.system.proxy.socks host': "''\n",
      'org.gnome.system.proxy.socks port': '0\n',
    }
    const run: CommandRunner = vi.fn(async (_file, args) => {
      const key = `${args[1] ?? ''} ${args[2] ?? ''}`
      const stdout = responses[key]
      if (stdout === undefined) throw new Error(`unexpected gsettings ${key}`)
      return { stdout, stderr: '' }
    })
    const discovered = await discoverSystemProxy({ platform: 'linux', run, launchNoProxy: 'example.com' })
    expect(discovered.source).toBe('os-linux')
    expect(discovered.httpProxy).toBe('http://proxy.internal:8080')
    expect(discovered.httpsProxy).toBe('http://proxy.internal:8443')
    expect(discovered.noProxy).toContain('example.com')
    expect(discovered.noProxy).toContain('10.0.0.0/8')
    expect(discovered.warnings.join('\n')).toContain('CIDR')

    const auto = await discoverSystemProxy({
      platform: 'linux',
      run: async () => ({ stdout: "'auto'\n", stderr: '' }),
    })
    expect(auto.source).toBe('system-direct')
    expect(auto.warnings.join('\n')).toContain('PAC')

    const missing = await discoverSystemProxy({
      platform: 'linux',
      run: async () => { throw Object.assign(new Error('not found'), { code: 'ENOENT' }) },
    })
    expect(missing.source).toBe('system-direct')
    expect(missing.warnings.join('\n')).toContain('not available')
  })

  it('parses double-quoted and escaped GVariant strings', () => {
    expect(parseGnomeString('"proxy\\"internal"\n')).toBe('proxy"internal')
    expect(parseGnomeString('"c\\\\d"\n')).toBe('c\\d')
    expect(parseGnomeString("'it\\'s'\n")).toBe("it's")
    expect(parseGnomeStringList('["a\\"b", "c\\\\d"]')).toEqual(['a"b', 'c\\d'])
    expect(parseGnomeStringList("['localhost', 'it\\'s']")).toEqual(['localhost', "it's"])
  })

  it('warns for SOCKS-only and mixed GNOME proxies', async () => {
    const socksOnly = await discoverSystemProxy({
      platform: 'linux',
      run: async (_file, args) => {
        const schema = String(args[1] ?? '')
        const key = String(args[2] ?? '')
        if (key === 'mode') return { stdout: "'manual'\n", stderr: '' }
        if (schema === 'org.gnome.system.proxy.socks' && key === 'host') return { stdout: "'socks.internal'\n", stderr: '' }
        if (schema === 'org.gnome.system.proxy.socks' && key === 'port') return { stdout: '1080\n', stderr: '' }
        if (key === 'port') return { stdout: '0\n', stderr: '' }
        if (key === 'ignore-hosts') return { stdout: '[]\n', stderr: '' }
        return { stdout: "''\n", stderr: '' }
      },
    })
    expect(socksOnly.source).toBe('system-direct')
    expect(socksOnly.httpProxy).toBeUndefined()
    expect(socksOnly.warnings.join('\n')).toContain('SOCKS')
    expect(socksOnly.warnings.join('\n')).toContain('dsh-http-proxy')

    const mixed = await discoverSystemProxy({
      platform: 'linux',
      run: async (_file, args) => {
        const schema = String(args[1] ?? '')
        const key = String(args[2] ?? '')
        if (key === 'mode') return { stdout: '"manual"\n', stderr: '' }
        if (schema.endsWith('.http') && key === 'host') return { stdout: '"proxy.internal"\n', stderr: '' }
        if (schema.endsWith('.http') && key === 'port') return { stdout: '8080\n', stderr: '' }
        if (schema.endsWith('.socks') && key === 'host') return { stdout: '"socks.internal"\n', stderr: '' }
        if (schema.endsWith('.socks') && key === 'port') return { stdout: 'uint32 1080\n', stderr: '' }
        if (key === 'ignore-hosts') return { stdout: '["localhost"]\n', stderr: '' }
        return { stdout: '""\n', stderr: '' }
      },
    })
    expect(mixed.source).toBe('os-linux')
    expect(mixed.httpProxy).toBe('http://proxy.internal:8080')
    expect(mixed.noProxy).toContain('localhost')
    expect(mixed.warnings.join('\n')).toContain('SOCKS')
  })

  it('reports an unsupported platform without throwing', async () => {
    const discovered = await discoverSystemProxy({ platform: 'freebsd', run: runner('') })
    expect(discovered.source).toBe('system-direct')
    expect(discovered.warnings.join('\n')).toContain('freebsd')
  })
})

describe('system mode precedence', () => {
  it('returns the launch environment itself when any proxy variable is set', async () => {
    const launch = lookup({ ALL_PROXY: 'http://env.example:8080', NO_PROXY: 'example.com' })
    const run = runner(SCUTIL)
    const resolved = await resolveProxyEnv({
      mode: 'system',
      manual: { proxyUrl: 'socks5://stale.example:1080' },
      launch,
      platform: 'darwin',
      run,
    })
    expect(run).not.toHaveBeenCalled()
    expect(resolved.source).toBe('launch-env')
    expect(resolved.lookup).toBe(launch)
    expect(resolved.lookup.get('ALL_PROXY')?.value).toBe('http://env.example:8080')
    expect(resolved.lookup.get('http_proxy')).toBeUndefined()
  })

  it('treats a blank launch proxy as unset and falls back to the OS', async () => {
    const launch = lookup({ http_proxy: '   ', NO_PROXY: 'kept.example' })
    const run = runner(SCUTIL)
    const resolved = await resolveProxyEnv({
      mode: 'system',
      manual: {},
      launch,
      platform: 'darwin',
      run,
    })
    expect(run).toHaveBeenCalledOnce()
    expect(resolved.source).toBe('os-darwin')
    expect(resolved.httpProxy).toBe('http://127.0.0.1:7890')
    expect(resolved.noProxy).toContain('kept.example')
  })

  it('does not consult the OS for none or manual, and manual never reads launch env', async () => {
    const launch = lookup({ https_proxy: 'http://env.example:8080' })
    const run = runner(SCUTIL)
    const none = await resolveProxyEnv({ mode: 'none', manual: { proxyUrl: 'socks5://127.0.0.1:1080' }, launch, platform: 'darwin', run })
    expect(none.source).toBe('none')
    expect(none.lookup.get('https_proxy')).toBeUndefined()
    expect(none.lookup.get('http_proxy')).toBeUndefined()
    const manual = await resolveProxyEnv({
      mode: 'manual',
      manual: { proxyUrl: 'http://manual.example:8080', noProxy: 'local.test' },
      launch,
      platform: 'darwin',
      run,
    })
    expect(manual.source).toBe('manual')
    expect(manual.lookup.get('http_proxy')?.value).toBe('http://manual.example:8080')
    expect(manual.lookup.get('https_proxy')?.value).toBe('http://manual.example:8080')
    expect(manual.lookup.get('HTTPS_PROXY')?.value).toBe('http://manual.example:8080')
    expect(manual.lookup.get('https_proxy')?.value).not.toContain('env.example')
    expect(run).not.toHaveBeenCalled()
    await expect(resolveProxyEnv({
      mode: 'manual',
      manual: {},
      launch,
      platform: 'darwin',
      run,
    })).rejects.toThrow(/proxyUrl/)
  })
})

describe('execFileCommand', () => {
  it('runs without a shell and rejects when the timeout fires', async () => {
    const literal = await execFileCommand(process.execPath, ['-e', 'process.stdout.write(process.argv[1])', 'a;b'], { timeout: 2000 })
    expect(literal.stdout).toBe('a;b')
    await expect(execFileCommand(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { timeout: 200 })).rejects.toThrow()
  })
})
