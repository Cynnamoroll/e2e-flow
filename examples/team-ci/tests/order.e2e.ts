import { expect } from 'e2e'
import { test } from '@e2e-dev/web'

test('Receipt total', async ({ app, screen }) => {
  await app.open()
  await test.step('Confirm order', async () => {
    await screen.getByRole('button', { name: 'Confirm' }).click()
    await expect(screen.getByTestId('total')).toHaveText('$24.00')
  })
})

test('Invoice status', async ({ app, screen }) => {
  await app.open()
  await expect(screen.getByTestId('invoice')).toHaveText('Paid')
})
