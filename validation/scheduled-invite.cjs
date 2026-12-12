const { chromium } = require('playwright-core')
const { randomBytes } = require('node:crypto')
const assert = require('node:assert/strict')
async function signUp(page, name) {
  await page.click('#registerTab')
  const password=randomBytes(20).toString('base64url')
  const username='qa_'+randomBytes(7).toString('hex')
  await page.fill('#authUsername',username)
  await page.fill('#authDisplayName',name)
  await page.fill('#authPassword',password)
  await page.fill('#authConfirm',password)
  await page.click('#authSubmit')
  await page.locator('#lobby').waitFor({state:'visible'})
  return username
}
async function run() {
  const args = ['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream']
  if (process.env.TEST_SPKI) args.push('--ignore-certificate-errors-spki-list='+process.env.TEST_SPKI)
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,args})
  try {
    const pages=[]
    for (const width of [1280,390]) {
      const ctx=await browser.newContext({viewport:{width,height:850},permissions:['clipboard-read','clipboard-write']})
      pages.push(await ctx.newPage())
    }
    const [host,guest]=pages
    await host.goto(process.env.MEETING_TEST_URL)
    await signUp(host,'预约主持')
    await host.getByRole('button',{name:'预约会议', exact:true}).click()
    const form=host.locator('.schedule-dialog')
    await form.getByLabel('会议主题').fill('跨设备预约测试')
    if (process.env.CREATE_ROOM_KEY) {
      await form.locator('summary').click()
      await form.getByLabel('创建密钥',{exact:true}).fill(process.env.CREATE_ROOM_KEY)
    }
    await form.getByRole('button',{name:'保存预约'}).click()
    await host.getByRole('button',{name:'复制邀请',exact:true}).click()
    const invite = await host.evaluate(()=>navigator.clipboard.readText())
    assert.ok(new URL(invite).searchParams.get('sid'))
    await guest.goto(invite)
    await guest.locator('#authInvite').filter({hasText:'跨设备预约测试'}).waitFor()
    const username=await signUp(guest,'预约参会者')
    await guest.getByRole('button',{name:'加入我的预约'}).click()
    await guest.getByRole('button',{name:'加入我的预约'}).waitFor({state:'hidden'})
    await host.getByRole('button',{name:'邀请参会',exact:true}).click()
    await host.getByLabel('对方的用户名').fill(username)
    await host.getByRole('button',{name:'发送邀请',exact:true}).click()
    await guest.locator('.invitation-inbox').filter({hasText:'预约主持'}).waitFor()
    console.log('PASS: host sent an addressed invitation and account inbox received it')
    console.log('PASS: schedule created, invite copied, mobile visitor previewed title/time and saved it after registration')
    await host.getByRole('button',{name:'开始会议',exact:true}).click()
    await host.waitForFunction(()=>document.querySelector('#connection').textContent==='已连接')
    await guest.locator('#schedules').getByRole('button',{name:'进入会议',exact:true}).click()
    await guest.waitForFunction(()=>document.querySelector('#connection').textContent==='已连接')
    assert.equal(await guest.locator('#roomTitle').textContent(),'跨设备预约测试')
    assert.equal(await host.locator('#end').isVisible(),true)
    assert.equal(await guest.locator('#end').isVisible(),false)
    host.on('dialog',d=>d.accept())
    await host.click('#end')
    await guest.locator('#lobby').waitFor({state:'visible'})
    console.log('PASS: host started once, guest joined same scheduled room, host ended for both')
  } finally { await browser.close() }
}
run().catch(e=>{console.error(e.message);process.exitCode=1})
