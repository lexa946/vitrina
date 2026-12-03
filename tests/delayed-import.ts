import { expect, type Page } from '@playwright/test'

export async function delayImport(page: Page) {
  await page.addInitScript(() => {
    class DelayedImportWorker extends Worker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options)
        this.addEventListener('message', event => {
          if (!event.data.output?.blob || !document.documentElement.hasAttribute('data-delay-import')) return
          event.stopImmediatePropagation()
          document.documentElement.setAttribute('data-import-waiting', 'true')
          window.addEventListener('acceptance:finish-import', () => {
            this.dispatchEvent(new MessageEvent('message', { data: event.data }))
          }, { once: true })
        })
      }
    }
    window.Worker = DelayedImportWorker
  })
  return {
    hold: () => page.evaluate(() => document.documentElement.setAttribute('data-delay-import', 'true')),
    waiting: () => expect(page.locator('html')).toHaveAttribute('data-import-waiting', 'true'),
    release: () => page.evaluate(() => {
      document.documentElement.removeAttribute('data-delay-import')
      window.dispatchEvent(new Event('acceptance:finish-import'))
    }),
  }
}
