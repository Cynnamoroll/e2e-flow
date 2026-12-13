import { expect } from 'e2e'
import { test } from '@e2e-dev/web'
import { checkpoint } from '../extension/checkpoint.ts'

test('Checkout', async ({ app, browser, screen }) => {
  await app.open()
  await checkpoint({ app, browser }, 'Review cart')
  await screen.getByRole('button', { name: 'Confirm' }).click()
  await browser.evaluate(async () => {
    await Promise.all(document.getAnimations().map(animation => animation.finished))
    return true
  })
  await checkpoint({ app, browser }, 'Confirm')
  await expect(screen).toHaveScreenshot('receipt.png')
})

test('Receipt total', async ({ app, screen }) => {
  await app.open()
  await screen.getByRole('button', { name: 'Confirm' }).click()
  await expect(screen.getByTestId('total')).toHaveText('$24.00')
})

test('Cart is available', async ({ app, screen }) => {
  await app.open()
  await expect(screen.getByTestId('item')).toHaveText('Grid notebook · 2')
  await expect(screen.getByRole('button', { name: 'Confirm' })).toBeVisible()
})
