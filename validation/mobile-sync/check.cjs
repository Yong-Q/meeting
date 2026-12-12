// Run against an isolated fixture. All persisted writes use the application's visible controls.
const { chromium, webkit, devices } = require('playwright-core')
const { randomBytes, createHash, X509Certificate } = require('node:crypto')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const url = process.env.MEETING_TEST_URL || 'https://localhost:25184'
const target = new URL(url)
if (target.protocol !== 'https:' || !['localhost','127.0.0.1'].includes(target.hostname)) throw Error('fixture 测试仅使用本机 HTTPS')
const dir = process.env.TEST_FIXTURE_DIR
if (!dir || !path.resolve(dir).startsWith(path.resolve(__dirname,'.live-'))) throw Error('请指定 fixture 输出的独立临时目录')
const file = path.join(dir,'case.json')
const digest = b => createHash('sha256').update(b).digest('hex')
const source = Buffer.from('同席会议跨设备文件验证\n会议资料：预算 ¥123.45\n','utf8')
const filename='跨设备议程.txt'

async function launch(name) {
  if (name==='webkit') return webkit.launch({headless:true})
  const cert=new X509Certificate(await fs.readFile(path.join(dir,'server.crt')))
  const pin=createHash('sha256').update(cert.publicKey.export({type:'spki',format:'der'})).digest('base64')
  return chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||undefined,
    args:['--no-sandbox','--ignore-certificate-errors-spki-list='+pin]})
}
async function sign(page, user, register=false){
  await page.goto(url)
  if(register) await page.click('#registerTab')
  await page.fill('#authUsername',user.username)
  await page.fill('#authPassword',user.password)
  if(register){
    await page.fill('#authConfirm',user.password)
    await page.fill('#authDisplayName','跨端测试成员')
  }
  await page.click('#authSubmit')
  await page.locator('#lobby').waitFor({state:'visible'})
}
async function writeDesktop() {
  const browser=await launch('chromium')
  try {
    const page=await browser.newPage({viewport:{width:1280,height:850}})
    const suffix=randomBytes(6).toString('hex')
    const user={username:'sync_'+suffix,password:randomBytes(18).toString('base64url'),
      title:'跨设备同步 '+suffix,chat:'桌面确认的聊天 '+suffix,note:'桌面保存的笔记 '+suffix,
      expectedSha256:digest(source)}
    await sign(page,user,true)
    await page.fill('#topic',user.title)
    await page.click('#enter')
    await page.waitForFunction(()=>document.querySelector('#connection').textContent==='已连接')
    const panel=page.locator('#panel')
    await panel.locator('textarea').fill(user.chat)
    await panel.getByRole('button',{name:'发送消息'}).click()
    await panel.getByText(user.chat,{exact:true}).waitFor()
    await page.locator('#sideTabs').getByRole('button',{name:'笔记'}).click()
    await panel.locator('textarea').fill(user.note)
    await panel.getByRole('button',{name:'添加笔记'}).click()
    await panel.getByText(user.note,{exact:true}).waitFor()
    await page.locator('#sideTabs').getByRole('button',{name:'文件'}).click()
    await page.locator('#uploadFile').setInputFiles({name:filename,mimeType:'text/plain',buffer:source})
    await panel.locator('.feed').getByText(filename,{exact:true}).waitFor()
    page.once('dialog',d=>d.accept())
    await page.click('#end')
    await page.locator('#lobby').waitFor({state:'visible'})
    await fs.writeFile(file,JSON.stringify(user),{mode:0o600,flag:'wx'})
    console.log(JSON.stringify({client:'desktop Chromium',version:browser.version(),stage:'registered/wrote chat, note and file/ended room',bytes:source.length,sha256:user.expectedSha256}))
  } finally {await browser.close()}
}
async function readMobile(engine,profile) {
  const user=JSON.parse(await fs.readFile(file,'utf8'))
  const browser=await launch(engine)
  try {
    // Credentials and localStorage are isolated from the desktop and the other mobile reader.
    const context=await browser.newContext({...devices[profile],acceptDownloads:true,ignoreHTTPSErrors:engine==='webkit'})
    assert.equal((await context.cookies()).length,0)
    const page=await context.newPage()
    await sign(page,user)
    await page.click('#openRecords')
    const record=page.locator('.record-line').filter({hasText:user.title})
    await record.getByText('已结束',{exact:true}).waitFor()
    await record.getByRole('button',{name:'查看记录'}).click()
    const modal=page.locator('.records-dialog')
    await modal.getByRole('heading',{name:user.title,exact:true}).waitFor()
    await modal.locator('section').filter({has:page.getByRole('heading',{name:/^聊天/})}).getByText(user.chat,{exact:false}).waitFor()
    await modal.locator('section').filter({has:page.getByRole('heading',{name:/^会议笔记/})}).getByText(user.note,{exact:false}).waitFor()
    const dl=page.waitForEvent('download')
    await modal.getByRole('link',{name:filename}).click()
    const downloaded=await dl
    assert.equal(await downloaded.failure(),null)
    const actual=await fs.readFile(await downloaded.path())
    assert.equal(downloaded.suggestedFilename(),filename)
    assert.deepEqual(actual,source)
    assert.equal(digest(actual),user.expectedSha256)
    console.log(JSON.stringify({client:engine,version:browser.version(),profile,stage:'independent login/read ended room/chat+note/downloaded correct file',bytes:actual.length,sha256:digest(actual)}))
  } finally {await browser.close()}
}
async function main(){
  if(!process.env.READ_ONLY)await writeDesktop()
  if(!process.env.ONLY_WEBKIT)await readMobile('chromium','Pixel 7')
  if(process.env.USE_WEBKIT==='1')await readMobile('webkit','iPhone 13')
  else await readMobile('chromium','iPhone 13')
}
main().catch(err=>{console.error(err.message);process.exitCode=1})
