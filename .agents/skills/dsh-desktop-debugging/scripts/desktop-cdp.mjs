#!/usr/bin/env node
/** Inspect one local DeepSeek Harness Desktop page over a loopback-only CDP port. */

import { writeFile } from 'node:fs/promises'

const args = process.argv.slice(2)
let port = 9222
const portIndex = args.indexOf('--port')
if (portIndex !== -1) {
  if (portIndex + 1 >= args.length) usage('Missing value after --port')
  port = Number(args[portIndex + 1])
  args.splice(portIndex, 2)
}
if (!Number.isInteger(port) || port < 1 || port > 65535) usage('Invalid CDP port')

const [command, ...rest] = args
if (command === undefined || command === 'help' || command === '--help' || command === '-h') {
  usage()
}

try {
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
  if (command === 'targets') {
    console.log(JSON.stringify(targets.map(({ id, title, type, url }) => ({ id, title, type, url })), null, 2))
    process.exit(0)
  }

  const target = targets.find((item) => item.type === 'page' && item.url === 'dsh-app://app/')
  if (!target) {
    throw new Error(`DeepSeek Harness page not found. Available targets: ${targets.map((item) => item.url).join(', ')}`)
  }
  const socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })

  try {
    if (command === 'eval') {
      const expression = rest[0]
      if (!expression) usage('eval requires a JavaScript expression')
      const result = await call(socket, 'Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      })
      console.log(JSON.stringify(result, null, 2))
    } else if (command === 'screenshot') {
      const output = rest[0]
      if (!output) usage('screenshot requires an output PNG path')
      const result = await call(socket, 'Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: false,
      })
      await writeFile(output, Buffer.from(result.data, 'base64'))
      console.log(output)
    } else {
      usage(`Unknown command: ${command}`)
    }
  } finally {
    socket.close()
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  console.error(`Start Desktop with a loopback CDP port, or check --port (current: ${port}).`)
  process.exitCode = 1
}

function call(socket, method, params) {
  const id = 1
  return new Promise((resolve, reject) => {
    const onMessage = (event) => {
      const message = JSON.parse(event.data)
      if (message.id !== id) return
      socket.removeEventListener('message', onMessage)
      if (message.error) reject(new Error(JSON.stringify(message.error)))
      else resolve(message.result)
    }
    socket.addEventListener('message', onMessage)
    socket.send(JSON.stringify({ id, method, params }))
  })
}

function usage(error) {
  if (error) console.error(error)
  console.error(`Usage:
  node desktop-cdp.mjs targets [--port 9222]
  node desktop-cdp.mjs eval '<expression>' [--port 9222]
  node desktop-cdp.mjs screenshot /tmp/dsh-desktop.png [--port 9222]

The CDP endpoint is always http://127.0.0.1; this script cannot target a remote host.`)
  if (error) process.exit(1)
  process.exit(0)
}
