const { chromium } = require('playwright-core')
const { randomBytes } = require('node:crypto')

async function register(page, displayName) {
 const password = randomBytes(20).toString('base64url')
 await page.click('#registerTab')
 await page.fill('#authUsername','qa_'+randomBytes(8).toString('hex'))
 await page.fill('#authDisplayName', displayName)
 await page.fill('#authPassword',password)
 await page.fill('#authConfirm',password)
 await page.click('#authSubmit')
 await page.locator('#lobby').waitFor({ state:'visible' })
}

const base = process.env.MEETING_TEST_URL || 'http://127.0.0.1:19483'
async function check() {
 const browser = await chromium.launch({executablePath:process.env.CHROME_PATH,args:[...(process.env.TEST_SPKI ? ['--ignore-certificate-errors-spki-list='+process.env.TEST_SPKI] : []),'--no-sandbox','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--autoplay-policy=no-user-gesture-required']})
 try {
 const pages = []
 for (const width of [1280,393]) {
   const ctx = await browser.newContext({viewport:{width,height:850},permissions:['microphone','camera','clipboard-read','clipboard-write']})
   const page = await ctx.newPage()
   page.on('pageerror', e => console.error(e.message))
   page.setDefaultTimeout(18000)
   pages.push(page)
 }
 const [host, guest] = pages
 await host.goto(base)
 await register(host,'主持人'); await host.fill('#topic','跨设备联调')
 if (process.env.CREATE_ROOM_KEY) { await host.locator('#keyDetails summary').click(); await host.fill('#createKey',process.env.CREATE_ROOM_KEY) }
 await host.click('#enter')
 await host.waitForFunction(()=>connection.textContent==='已连接')
 await host.click('#invite')
 const link = await host.evaluate(()=>navigator.clipboard.readText())
 await guest.goto(link)
 await register(guest,'移动端成员'); await guest.click('#enter')
 await guest.waitForFunction(()=>connection.textContent==='已连接')
 await guest.click('#camera'); await guest.click('#mic')
 await host.waitForFunction(()=>document.querySelector('#gallery video')?.videoWidth>0 && document.querySelector('#sounds audio')?.currentTime>0)
 console.log('PASS: desktop and mobile-size Chromium joined; guest fake camera frames and remote audio playing on desktop')
 await host.fill('textarea','收到音视频'); await host.click('button:text-is("发送消息")')
 await guest.waitForSelector('text=收到音视频')
 console.log('PASS: room chat delivered')
 await host.click('#share')
 await guest.waitForFunction(()=>document.querySelector('.share video')?.videoWidth>0)
 console.log('PASS: desktop simulated screen share rendered on mobile-size viewport')
 await host.click('#share')
 await guest.reload()
 await guest.click('button:has-text("重新进入会议")')
 await guest.waitForFunction(()=>connection.textContent==='已连接')
 console.log('PASS: browser refresh and room re-entry')
 host.on('dialog', dialog => dialog.accept())
 await host.click('#end')
 await guest.waitForFunction(()=>!document.querySelector('#lobby').hidden)
 console.log('PASS: host ended room and guest returned to lobby')
 } finally { await browser.close() }
}
check().catch(e=>{console.error(e);process.exitCode=1})
