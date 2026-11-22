// Capture README screenshots with headless Chrome over the DevTools protocol (no dependencies).
// Usage: DEMO_PASSWORD=… node capture.mjs http://localhost:5174 ./docs
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const [baseUrl, outDir] = process.argv.slice(2)
const chromePath =
  process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const port = 9333
const profile = mkdtempSync(join(tmpdir(), 'shared-cal-shot-'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const chrome = spawn(
  chromePath,
  [
    '--headless=new',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--hide-scrollbars',
    'about:blank',
  ],
  { stdio: 'ignore' },
)

try {
  let targets
  for (let i = 0; i < 50 && !targets; i++) {
    targets = await fetch(`http://127.0.0.1:${port}/json/list`)
      .then((r) => r.json())
      .catch(() => sleep(200).then(() => undefined))
  }
  if (!targets) throw new Error('Chrome did not start')

  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl)
  await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }))
  let nextId = 0
  const pending = new Map()
  ws.addEventListener('message', (e) => {
    const msg = JSON.parse(e.data)
    const waiter = msg.id && pending.get(msg.id)
    if (!waiter) return
    pending.delete(msg.id)
    if (msg.error) waiter.reject(new Error(msg.error.message))
    else waiter.resolve(msg.result)
  })
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++nextId
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params }))
    })
  const evaluate = async (expression) =>
    (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }))
      .result.value
  const waitFor = async (expression, timeout = 20000) => {
    for (const start = Date.now(); Date.now() - start < timeout; await sleep(200)) {
      if (await evaluate(expression)) return
    }
    throw new Error(`Timed out waiting for: ${expression}`)
  }

  async function shoot(file, { width, height, scale, mobile }) {
    await send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: scale,
      mobile,
    })
    await send('Page.navigate', { url: `${baseUrl}/?year=2027` })
    await waitFor(`document.querySelectorAll('.bar').length > 0`)
    await evaluate(`document.fonts.ready.then(() => true)`)
    await sleep(800)
    const { data } = await send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(outDir, file), Buffer.from(data, 'base64'))
    console.log(`  ${file} (${width}×${height} @${scale}x)`)
  }

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Page.navigate', { url: `${baseUrl}/` })
  await waitFor(`document.readyState === 'complete'`)
  const signedIn = await evaluate(
    `fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alex', password: ${JSON.stringify(process.env.DEMO_PASSWORD)} }) })
      .then((r) => r.ok)`,
  )
  if (!signedIn) throw new Error('Demo sign-in failed')

  await shoot('screenshot-desktop.png', { width: 1440, height: 900, scale: 2, mobile: false })
  await shoot('screenshot-phone.png', { width: 390, height: 844, scale: 2, mobile: true })
  ws.close()
} finally {
  // Wait for Chrome to exit before deleting its profile, or it's still writing into it.
  await new Promise((resolve) => {
    chrome.once('exit', resolve)
    chrome.kill()
  })
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
