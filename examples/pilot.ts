import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { settings } from '../extension/upload.ts'

let changed = false
const shop = createServer((req, res) => {
  if (req.url?.endsWith('.svg')) {
    res.setHeader('Content-Type', 'image/svg+xml')
    res.end(`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" rx="${changed ? 16 : 6}" fill="#41248b"/><path d="M8 10h16l-8 14z" fill="white"/></svg>`)
    return
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.end(`<!doctype html><title>Paper Shop</title>
    <style>
    body{background:#f4f1fb;font:18px sans-serif;color:#282148;margin:72px auto;width:460px}
    main{padding:38px;background:white;border-radius:20px;box-shadow:0 15px 45px #33257710}
    header,p{display:flex;align-items:center;gap:12px}b{margin-left:auto}
    button{border:0;border-radius:9px;width:100%;padding:14px;background:#4934aa;color:white;font:bold 18px sans-serif}
    .done{background:${changed ? '#bb3e25' : '#127561'};font-family:${changed ? 'serif' : 'sans-serif'};
      animation:receipt ${changed ? '650ms ease-in' : '220ms ease-out'}}
    @keyframes receipt{from{transform:translateY(9px);opacity:0}}
    </style><main><header><img data-flow src="/${changed ? 'round' : 'square'}.svg">Paper Shop</header>
    <h1 data-flow>Order summary</h1><p><span data-testid="item">Grid notebook · 2</span><b data-testid="total">$24.00</b></p>
    <button data-flow="receipt" onclick="this.className='done';this.textContent='Order confirmed';
    document.querySelector('b').textContent='${changed ? '$42.00' : '$24.00'}'">Confirm</button></main>`)
})
shop.listen(0, '127.0.0.1')
await once(shop, 'listening')
try {
  const address = shop.address()
  assert(address && typeof address !== 'string')
  const env = await settings()
  await mkdir('examples/.e2e-flow/pilot', { recursive: true })
  const spec = await readFile('examples/checkout.e2e.ts', 'utf8')
  await writeFile('examples/.e2e-flow/pilot/checkout.e2e.ts', spec.replace('../extension/', '../../../extension/'))
  for (changed of [false, true]) {
    const child: ChildProcess = spawn(process.execPath, [
      'node_modules/e2e/dist/cli/bin.js', 'run', '--config', 'examples/e2e.config.ts',
      ...(changed ? [] : ['--update-snapshots']),
    ], {
      stdio: 'inherit',
      env: { ...process.env, E2E_TELEMETRY_DISABLED: '1', PILOT_APP: `http://127.0.0.1:${address.port}`, PILOT_SYNC: env.E2E_FLOW_URL ? '1' : '0' },
    })
    const [code] = await once(child, 'close')
    assert.equal(code, changed ? 1 : 0)
  }
} finally {
  shop.close()
}
