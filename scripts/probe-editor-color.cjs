const { chromium } = require('@playwright/test')
const { readFileSync } = require('node:fs')
const os = require('node:os')
const { setTimeout: delay } = require('node:timers/promises')

const build = readFileSync('dist/index.html', 'utf8').match(/assets\/index-[^"]+\.js/)?.[0]
const fixtures = ['01-today', '02-calendar', '03-projects', '04-focus', '05-progress']
  .map(name => `assets/punkt-screens/${name}.png`)
const baseURL = process.env.SKRINPAK_PERF_URL ?? 'http://localhost:4173'
const repeats = Number(process.env.SKRINPAK_PERF_REPEATS ?? 20)
const burst = Number(process.env.SKRINPAK_PERF_BURST ?? 1)
const counts = (process.env.SKRINPAK_PERF_COUNTS ?? '10,3').split(',').map(Number)
const mode = process.env.SKRINPAK_PERF_MODE ?? 'text'
const templates = (process.env.SKRINPAK_PERF_TEMPLATES ?? 'red-ribbon,panorama,offset').split(',')

function instrument() {
  const bitmaps = new WeakMap()
  const capture = event => {
    const probe = window.colorProbe
    if (!probe || probe.start || !(event.target instanceof HTMLElement)) return
    const target = event.target
    const match = probe.action === 'auto' ? event.type === 'click' && target.closest('button')?.textContent === 'Авто' :
      event.type !== 'click' && target.matches(probe.selector) && target.value.toLowerCase() === probe.value
    if (match) probe.start = performance.now()
  }
  for (const event of ['input', 'change', 'click']) document.addEventListener(event, capture, true)

  window.Worker = class extends Worker {
    jobs = new Map()

    constructor(...args) {
      super(...args)
      this.addEventListener('message', ({ data }) => {
        const job = this.jobs.get(data.id)
        this.jobs.delete(data.id)
        if (!job || !data.output?.bitmap) return
        job.worker = Math.round(performance.now() - job.sent)
        bitmaps.set(data.output.bitmap, job)
      })
    }

    postMessage(request, ...args) {
      const probe = window.colorProbe
      if (probe?.start && request.task === 'render') {
        const { target, width } = request.input
        const { series } = target.project
        const palette = series.v3?.palette ?? 'primary'
        const value = probe.action === 'palette' ? palette : probe.action === 'heading' ?
          (series.v3?.colorsByPalette?.[palette]?.heading ?? series.v3?.colors?.heading) : series.textColor
        if ((value ?? '').toLowerCase() === probe.value) {
          this.jobs.set(request.id, { probe, index: target.index, width, sent: performance.now() })
        }
      }
      super.postMessage(request, ...args)
    }
  }

  const draw = CanvasRenderingContext2D.prototype.drawImage
  CanvasRenderingContext2D.prototype.drawImage = function (bitmap, ...args) {
    draw.call(this, bitmap, ...args)
    const job = bitmaps.get(bitmap)
    const probe = window.colorProbe
    if (job?.probe !== probe || !job || !this.canvas.closest('.editor-frame')) return
    probe.results[job.index] = { ms: Math.round(performance.now() - probe.start), worker: job.worker }
  }
}

async function nativeColor(locator, color) {
  await locator.evaluate((element, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
  }, color)
}

async function measure(page, template, count) {
  const v3 = template !== 'offset'
  const action = mode === 'palette' ? (v3 ? 'palette' : 'auto') : (v3 ? 'heading' : 'text')
  const selector = v3 ? '#v3-hex-heading' : '#text-color'
  const palette = page.getByLabel('Цветовая палитра')
  const color = page.locator(selector)
  const auto = page.getByRole('button', { name: 'Авто', exact: true })
  const setColor = v3 ? value => color.fill(value) : value => nativeColor(color, value)

  await page.addInitScript(instrument)
  await page.goto(baseURL)
  await page.getByRole('button', { name: 'Выбрать шаблон', exact: true }).click()
  await page.locator(`.template-card:has(.template-art.${template})`)
    .getByRole('button', { name: 'Смотреть шаблон' }).click()
  await page.getByRole('button', { name: 'Использовать шаблон' }).click()
  await page.getByLabel('Исходные скриншоты').setInputFiles([...fixtures, ...fixtures].slice(0, count))
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  if (v3) await page.getByLabel('Кадров в серии').selectOption(String(count))
  if (action === 'palette') await palette.evaluate(element => { element.id = 'perf-palette' })
  await page.waitForFunction(expected => {
    const frames = [...document.querySelectorAll('.editor-frame canvas')]
    return frames.length === expected && frames.every(frame => frame.getContext('2d').getImageData(0, 0, 1, 1).data[3] === 255)
  }, count)

  const rows = []
  for (let round = 0; round < repeats; round++) {
    const value = action === 'auto' ? '' : action === 'palette' ?
      (round % 2 ? 'primary' : 'alternative') : (round % 2 ? '#994722' : '#142450')
    if (action === 'auto') {
      await nativeColor(page.locator('#text-color'), '#142450')
      await auto.waitFor()
    }
    await page.evaluate(({ selector, value, action }) => {
      const strip = document.querySelector('.editor-strip').getBoundingClientRect()
      const visible = [...document.querySelectorAll('.editor-frame canvas')].flatMap((element, index) => {
        const rect = element.getBoundingClientRect()
        return rect.left >= strip.left && rect.right <= strip.right && rect.bottom > 0 && rect.top < innerHeight ? [index] : []
      })
      window.colorProbe = { selector, value, action, start: 0, visible, results: {} }
    }, { selector: action === 'palette' ? '#perf-palette' : selector, value, action })

    if (action === 'auto') await auto.click()
    else if (action === 'palette') await palette.selectOption(value)
    else {
      for (let i = 1; i < burst; i++) {
        await setColor('#3649' + i.toString(16).padStart(2, '0'))
        await delay(40)
      }
      await setColor(value)
    }

    try {
      await page.waitForFunction(expected => Object.keys(window.colorProbe.results).length === expected, count, { timeout: 15_000 })
    } catch (error) {
      console.error(JSON.stringify(await page.evaluate(() => window.colorProbe)))
      throw error
    }
    rows.push(await page.evaluate(() => {
      const { visible, results } = window.colorProbe
      const all = Object.values(results)
      const visibleTimes = visible.map(index => results[index].ms)
      return {
        first: Math.min(...all.map(result => result.ms)),
        selected: results[0].ms,
        last: Math.max(...all.map(result => result.ms)),
        visibleComplete: Math.max(...visibleTimes),
        visibleSpread: Math.max(...visibleTimes) - Math.min(...visibleTimes),
        visible: visible.length,
        workerTotal: all.reduce((sum, result) => sum + result.worker, 0),
      }
    }))
  }
  return rows
}

async function main() {
  console.log(JSON.stringify({ build, os: os.release(), cpu: os.cpus()[0].model, ramGiB: Math.round(os.totalmem() / 2 ** 30) }))
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    for (const count of counts) {
      for (const template of templates) {
        const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
        const rows = await measure(page, template, count)
        console.log(JSON.stringify({ template, count, mode, burst, browser: browser.version(), rows }))
        await page.close()
      }
    }
  } finally {
    await browser.close()
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
