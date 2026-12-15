import { expect, test } from '@playwright/test'

test('Код проверяется автоматически, повторная отправка только по кнопке', async ({ page }) => {
  let sends = 0
  const codes: string[] = []
  await page.route('**/api/v1/auth/challenges', route =>
    route.fulfill({ status: 201, json: { challengeId: String(++sends), resendAfter: 2 } }))
  await page.route('**/api/v1/auth/verify', route => {
    codes.push(route.request().postDataJSON().code)
    return route.fulfill({ status: 422, json: { code: 'InvalidOrExpiredCode' } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Email').fill('person@example.org')
  await dialog.getByText('Получить код').click()
  const input = dialog.getByLabel('Одноразовый код')
  await expect(input).toBeFocused()
  await page.keyboard.type('482')
  await page.keyboard.press('Backspace')
  await page.keyboard.type('0012')
  await expect(input).toHaveAttribute('aria-invalid', 'true')
  await expect(input).toBeFocused()
  await page.setViewportSize({ width: 320, height: 640 })
  await expect(dialog.locator('.code-marks span')).toHaveCount(6)
  await expect(dialog.locator('.code-marks span').first()).toHaveCSS('background-color', 'rgb(179, 40, 40)')
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  const resend = dialog.getByText('Отправить код повторно')
  await expect(resend).toBeEnabled()
  expect(sends).toBe(1)
  await resend.click()
  await expect(input).toBeFocused()
  await expect(input).toHaveAttribute('aria-invalid', 'false')
  await input.evaluate(el => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', '012 345')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  await expect(dialog.getByRole('alert')).toBeVisible()
  expect(codes).toEqual(['480012', '012345'])
  expect(sends).toBe(2)
})

test('Email проверяется до отправки, Enter отправляет один запрос и адрес сохраняется', async ({ page }) => {
  let sends = 0
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/v1/auth/challenges', async route => {
    sends++
    await pending
    await route.fulfill({ status: 201, json: { challengeId: 'test', resendAfter: 60 } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const dialog = page.getByRole('dialog')
  const email = dialog.getByLabel('Email', { exact: true })
  await expect(email).toBeFocused()
  await email.press('Enter')
  await expect(dialog.getByRole('alert')).toHaveText('Введите адрес электронной почты.')
  await email.fill('user@example')
  await dialog.getByText('Получить код').click()
  await expect(email).toHaveAttribute('aria-invalid', 'true')
  await expect(email).toBeFocused()
  expect(sends).toBe(0)
  await email.fill('person@example.org')
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await page.setViewportSize({ width: 320, height: 640 })
  await expect(dialog.getByText('Получить код')).toBeVisible()
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await email.press('Enter')
  await expect(dialog.getByText('Отправляем…')).toBeDisabled()
  await email.press('Enter')
  release()
  await expect(dialog.getByLabel('Одноразовый код')).toBeFocused()
  expect(sends).toBe(1)
  await dialog.getByText('Изменить email').click()
  await expect(email).toBeFocused()
  await expect(email).toHaveValue('person@example.org')
})
