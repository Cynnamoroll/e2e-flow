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
    .secondary{margin-bottom:12px;color:#4934aa;background:#f4f1fb}
    .book{height:80px;width:62px;border-radius:4px;background:repeating-linear-gradient(#dacffb 0 1px,transparent 1px 10px),repeating-linear-gradient(90deg,#dacffb 0 1px,white 1px 10px);border:3px solid #4934aa;border-left-width:9px}
    .done{background:${changed ? '#bb3e25' : '#127561'};font-family:${changed ? 'serif' : 'sans-serif'};
      animation:receipt ${changed ? '650ms ease-in' : '220ms ease-out'}}
    @keyframes receipt{from{transform:translateY(9px);opacity:0}}
    </style><main><header><img data-flow src="/${changed ? 'round' : 'square'}.svg">Paper Shop</header>
    <h1 data-flow>Stationery</h1>
    <section><p><span class="book"></span>Grid notebook<br>Pack of two<b>$24.00</b></p>
    <button data-flow onclick="cart()">Add to cart</button></section></main>
    <script>
    let quantity = 2
    const heading = document.querySelector('h1')
    const panel = document.querySelector('section')
    function item() {
      return '<p><span data-testid="item">Grid notebook · ' + quantity +
        '</span><b data-testid="total">$' + quantity * 12 + '.00</b></p>'
    }
    function cart() {
      heading.textContent = 'Your cart'
      panel.innerHTML = item() + '<button class="secondary" onclick="edit()">Edit quantity</button>' +
        '<button data-flow onclick="checkout()">Checkout</button>'
    }
    function edit() {
      heading.textContent = 'Edit quantity'
      panel.innerHTML = item() + '<button class="secondary" onclick="quantity++;edit()">Add one</button>' +
        '<button data-flow onclick="cart()">Save changes</button>'
    }
    function checkout() {
      heading.textContent = 'Order summary'
      panel.innerHTML = item() + '<button data-flow="receipt" onclick="receipt(this)">Confirm</button>'
    }
    function receipt(button) {
      button.className = 'done'
      button.textContent = 'Order confirmed'
      ${changed ? `document.querySelector('b').textContent='$42.00'` : ''}
    }
    </script>`)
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
