import { expect } from 'e2e'
import { test } from '@e2e-dev/web'
import { checkpoint } from 'e2e-flow-reporter'

test('Receipt total', async ({ app, browser, screen }) => {
  await app.open()
  await screen.getByRole('button', { name: 'Confirm order' }).click()
  await browser.evaluate(async () => {
    await document.fonts.ready
    await Promise.all(document.getAnimations().map(animation => animation.finished))
    return true
  })
  await checkpoint({ app, browser }, 'Receipt', { screenId: 'receipt', action: 'Confirm order' })
  await expect(screen.getByTestId('total')).toHaveText('$24.00')
})

test('Checkout summary', async ({ app, browser, screen }) => {
  await app.open()
  await expect(screen.getByTestId('summary')).toHaveText('2 × $12.00')
  await browser.evaluate(async () => { await document.fonts.ready; return true })
  await checkpoint({ app, browser }, 'Checkout', { screenId: 'checkout' })
})
