import { expect, type TestFixtures } from 'e2e'
import { test, type WebFixtures } from '@e2e-dev/web'
import { checkpoint } from '../../extension/checkpoint.ts'

async function inviteViewer({ app, browser, screen }: WebFixtures & Pick<TestFixtures, 'screen'>) {
  await app.open()
  await browser.evaluate(async () => { await document.fonts.ready; return true })
  await checkpoint({ app, browser }, 'Team members', { screenId: 'members' })
  await screen.getByRole('button', { name: 'Invite member' }).click()
  await screen.getByRole('radio', { name: 'Viewer Read the journal' }).click()
  await checkpoint({ app, browser }, 'Invite member', { screenId: 'invite', action: 'Invite member' })
  await screen.getByRole('button', { name: 'Send invite' }).click()
  await checkpoint({ app, browser }, 'Invitation', {
    screenId: 'invitation', action: 'Send invite',
    verify: () => expect(screen.getByTestId('role')).toHaveText('Viewer'),
  })
}

test('Viewer invitation', async ({ app, browser, screen }) => {
  await inviteViewer({ app, browser, screen })
  await screen.getByRole('button', { name: 'Accept invite' }).click()
  await browser.evaluate(async () => {
    await Promise.all(document.getAnimations().map(animation => animation.finished))
    return true
  })
  await checkpoint({ app, browser }, 'Project access', {
    screenId: 'access', action: 'Accept invite',
    verify: () => expect(screen.getByTestId('permission')).toHaveText('View only'),
  })
  await expect(screen.getByRole('button', { name: 'Edit project' })).toBeDisabled()
})

test('Decline invitation', async ({ app, browser, screen }) => {
  await inviteViewer({ app, browser, screen })
  await screen.getByRole('button', { name: 'Decline' }).click()
  await checkpoint({ app, browser }, 'Declined', {
    screenId: 'declined', action: 'Decline',
    verify: () => expect(screen.getByTestId('notice')).toHaveText('You have not joined this project.'),
  })
})
