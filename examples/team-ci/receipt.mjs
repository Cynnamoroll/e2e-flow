import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'

const scenario = process.argv[2]
if (!['pass', 'fail'].includes(scenario)) throw new Error('Usage: node receipt.mjs pass|fail')
const total = scenario === 'fail' ? '$42.00' : '$24.00'
const app = createServer((request, response) => {
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
  response.end(`<!doctype html><title>Paper receipts</title>
      <h1>Order summary</h1>
      <p>Invoice: <span data-testid="invoice">Paid</span></p>
      <button onclick="document.querySelector('output').textContent='${total}'">Confirm</button>
      <output data-testid="total">Pending</output>`)
})
app.listen(0, '127.0.0.1')
await once(app, 'listening')
try {
  const job = spawn('sh', ['job.sh'], {
    stdio: 'inherit',
    env: { ...process.env, PAPER_APP: `http://127.0.0.1:${app.address().port}` },
  })
  const [code] = await once(job, 'close')
  process.exitCode = code ?? 1
} finally {
  app.close()
  app.closeAllConnections()
}
