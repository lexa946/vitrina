import { chromium } from 'playwright'
import { readFile, writeFile } from 'node:fs/promises'

// Run from the project root after changing the branding.
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } })
  const logo = await readFile('assets/brand/skrinpak-logo.svg', 'utf8')
  const screen = async name => 'data:image/png;base64,' + (await readFile('assets/punkt-screens/' + name + '.png')).toString('base64')
  await page.setContent(`<style>
    body{margin:0;padding:62px 66px;background:#f4f6ed;color:#17231b;font:32px Arial}
    h1{font:bold 78px/1.02 Arial;letter-spacing:-4px;margin:55px 0 42px}
    span{background:#d5ff7b;padding:0 10px;border-radius:14px}
    img{position:absolute;width:262px;border:9px solid #17231b;border-radius:38px;box-shadow:0 24px 48px #13271935}
    aside{position:absolute;inset:0 0 0 660px;background:#2447ec;transform:skew(-10deg);width:700px}
    </style>${logo}<h1>Редактор<br>скриншотов<br>для <span>RuStore</span></h1>skrinpak.ru
    <aside></aside>
    <img style="left:913px;top:24px;transform:rotate(8deg)" src="${await screen('02-calendar')}">
    <img style="left:649px;top:96px;transform:rotate(-8deg)" src="${await screen('01-today')}">`)
  await page.screenshot({path:'public/skrinpak-card.jpg',quality:92})
  const icon = await readFile('public/favicon.svg','utf8')
  await page.setContent('<style>body{margin:0}svg{display:block;width:100%}</style>'+icon)
  const render = async size => {
    await page.setViewportSize({width:size,height:size})
    return page.screenshot({omitBackground:true})
  }
  const apple = await render(180)
  for (const suffix of ['', '-precomposed']) await writeFile('public/apple-touch-icon'+suffix+'.png', apple)
  const png = await render(48)
  const header = Buffer.from([0,0,1,0,1,0,48,48,0,0,1,0,32,0,0,0,0,0,22,0,0,0])
  header.writeUInt32LE(png.length,14)
  await writeFile('public/favicon.ico', Buffer.concat([header,png]))
} finally {
  await browser.close()
}
