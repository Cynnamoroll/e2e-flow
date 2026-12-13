import { expect, type TestFixtures } from 'e2e'
import { test, type WebFixtures } from '@e2e-dev/web'
import { checkpoint } from '../extension/checkpoint.ts'

type Shop = WebFixtures & Pick<TestFixtures, 'screen'>

async function openCart({ app, browser, screen }: Shop) {
  await app.open()
  await checkpoint({ app, browser }, 'Catalog', { screenId: 'catalog' })
  await screen.getByRole('button', { name: 'Add to cart' }).click()
  await checkpoint({ app, browser }, 'Review cart', { screenId: 'cart', action: 'Add to cart' })
}

async function order({ app, browser, screen }: Shop) {
  await openCart({ app, browser, screen })
  await screen.getByRole('button', { name: 'Checkout' }).click()
  await checkpoint({ app, browser }, 'Checkout', { screenId: 'checkout', action: 'Checkout' })
  await screen.getByRole('button', { name: 'Confirm' }).click()
  await browser.evaluate(async () => {
    await Promise.all(document.getAnimations().map(animation => animation.finished))
    return true
  })
}

test('Checkout', async ({ app, browser, screen }) => {
  await order({ app, browser, screen })
  await checkpoint({ app, browser }, 'Confirm', { screenId: 'receipt', action: 'Confirm' })
  await expect(screen).toHaveScreenshot('receipt.png')
})

test('Receipt total', async ({ app, browser, screen }) => {
  await order({ app, browser, screen })
  await checkpoint({ app, browser }, 'Confirm', {
    screenId: 'receipt', action: 'Confirm',
    verify: () => expect(screen.getByTestId('total')).toHaveText('$24.00'),
  })
})

test('Cart is available', async ({ app, browser, screen }) => {
  await openCart({ app, browser, screen })
  await expect(screen.getByTestId('item')).toHaveText('Grid notebook · 2')
  await screen.getByRole('button', { name: 'Edit quantity' }).click()
  await checkpoint({ app, browser }, 'Edit quantity', { screenId: 'edit-quantity', action: 'Edit quantity' })
  await screen.getByRole('button', { name: 'Add one' }).click()
  await screen.getByRole('button', { name: 'Save changes' }).click()
  await checkpoint({ app, browser }, 'Review cart', { screenId: 'cart', action: 'Save changes' })
  await expect(screen.getByTestId('item')).toHaveText('Grid notebook · 3')
  await expect(screen.getByTestId('total')).toHaveText('$36.00')
})
