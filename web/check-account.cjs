// Set MEETING_TEST_URL to a disposable test deployment. Creates an account and a room.
const { chromium } = require('playwright-core');
const { randomBytes } = require('node:crypto');
const assert = require('node:assert/strict');
const path = require('node:path');

async function run() {
  const base = process.env.MEETING_TEST_URL;
  assert(base, '请设置 MEETING_TEST_URL');
  const browser = await chromium.launch({executablePath: process.env.CHROME_PATH, args: process.env.TEST_CERT_SPKI ? ['--ignore-certificate-errors-spki-list=' + process.env.TEST_CERT_SPKI] : []});
  try {
    const context = await browser.newContext({viewport:{width:1280,height:850}});
    const page = await context.newPage();
    const username = 'web-' + randomBytes(6).toString('hex');
    const password = randomBytes(18).toString('base64url');
    const replacement = randomBytes(18).toString('base64url');
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    async function screenshot(name) {
      if (process.env.MEETING_SCREENSHOTS) await page.screenshot({
        path:path.join(process.env.MEETING_SCREENSHOTS,name + '.png'), fullPage:true,
      });
    }
    async function checkWidth() {
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    async function login(secret) {
      await page.fill('#authUsername',username);
      await page.fill('#authPassword',secret);
      await page.click('#authSubmit');
    }
    await page.goto(base);
    await page.waitForSelector('#authForm');
    await checkWidth();
    await screenshot('login-desktop');
    await page.click('#registerTab');
    await page.fill('#authUsername',username);
    await page.fill('#authDisplayName','林澄');
    await page.fill('#authPassword',password);
    await page.fill('#authConfirm','mismatch');
    await page.click('#authSubmit');
    await page.waitForSelector('#authError:visible');
    await page.fill('#authConfirm',password);
    await page.click('#authSubmit');
    await page.waitForSelector('#lobby');
    assert.equal(await page.inputValue('#name'),'林澄');
    await screenshot('lobby-desktop');
    await page.setViewportSize({width:360,height:780});
    await checkWidth();
    await screenshot('lobby-mobile');
    await page.click('#accountMenu');
    await page.fill('#currentPassword','intentionally-wrong');
    await page.fill('#newPassword',replacement);
    await page.fill('#newPasswordConfirm',replacement);
    await page.click('#changePassword');
    await page.waitForSelector('#profileError:visible');
    await page.fill('#currentPassword',password);
    await page.click('#changePassword');
    await page.waitForFunction(() => !document.querySelector('#profileDialog').open || !document.querySelector('#profileError').hidden);
    assert(!(await page.locator('#profileDialog').isVisible()),await page.locator('#profileError').innerText());
    await page.click('#accountMenu');
    await page.click('#logout');
    await page.waitForSelector('#authForm');
    await checkWidth();
    await screenshot('login-mobile');
    await login(password);
    await page.waitForSelector('#authError:visible');
    await login(replacement);
    await page.waitForSelector('#lobby');
    await page.reload();
    await page.waitForSelector('#lobby');
    await page.fill('#topic','产品团队周会');
    if (process.env.CREATE_ROOM_KEY) {
      await page.click('#keyDetails summary');
      await page.fill('#createKey',process.env.CREATE_ROOM_KEY);
    }
    await page.click('#enter');
    await page.waitForFunction(() => document.querySelector('#connection')?.textContent==='已连接');
    await page.setViewportSize({width:1280,height:850});

    await page.click('#leave');
    await page.reload();
    await page.click('.resume');
    await page.waitForFunction(() => document.querySelector('#connection')?.textContent==='已连接');
    const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem('meeting-session')));
    const invite = new URL(base);
    invite.searchParams.set('room',saved.roomId);
    invite.searchParams.set('invite',saved.invite);
    const guest = await browser.newPage({viewport:{width:360,height:780}});
    await guest.goto(invite.href);
    await guest.waitForSelector('#authInvite');
    const guestName = 'guest-' + randomBytes(6).toString('hex');
    await guest.click('#registerTab');
    await guest.fill('#authUsername',guestName);
    await guest.fill('#authDisplayName','许乔');
    await guest.fill('#authPassword',password);
    await guest.fill('#authConfirm',password);
    await guest.click('#authSubmit');
    await guest.waitForSelector('#inviteInput');
    assert.equal(await guest.inputValue('#inviteInput'),invite.href);
    await page.getByRole('button',{name:'成员',exact:true}).click();
    await page.fill('#inviteUsername',guestName);
    await page.getByRole('button',{name:'发送邀请',exact:true}).click();
    await page.getByText('已发送入会邀请',{exact:true}).waitFor();
    await guest.reload();
    await guest.getByRole('button',{name:'接受并入会',exact:true}).click();
    await guest.waitForFunction(() => document.querySelector('#connection')?.textContent==='已连接');
    await guest.click('#raiseHand');
    await page.locator('.hand-queue').getByRole('button',{name:'放下',exact:true}).click();
    await guest.waitForSelector('#raiseHand[aria-pressed="false"]');
    await guest.getByRole('button',{name:'问答',exact:true}).click();
    await guest.getByLabel('向主持人提问…').fill('什么时候提交材料？');
    await guest.getByRole('button',{name:'提交提问'}).click();
    await page.getByRole('button',{name:'问答',exact:true}).click();
    await page.getByLabel('回复这条提问').fill('周五下午前。');
    await page.getByRole('button',{name:'回复',exact:true}).click();
    await guest.getByText('周五下午前。',{exact:true}).waitFor();
    await screenshot('meeting-desktop');
    await guest.getByRole('button',{name:'文件',exact:true}).click();
    const contents = Buffer.from('会议材料：草案与结论。\n');
    await guest.setInputFiles('#uploadFile',{name:'会议材料.txt',mimeType:'text/plain',buffer:contents});
    await guest.getByText('会议材料.txt',{exact:true}).waitFor();
    await page.getByRole('button',{name:'文件',exact:true}).click();
    const [download] = await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'下载',exact:true}).click()]);
    assert.equal(download.suggestedFilename(),'会议材料.txt');
    const chunks = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk);
    assert.deepEqual(Buffer.concat(chunks),contents);
    page.once('dialog',dialog => dialog.accept());
    await page.click('#end');
    await guest.waitForSelector('#lobby');
    assert.deepEqual(errors,[]);
    console.log('PASS: desktop/mobile auth, confirmation, password change, logout/login, invite after login, host resume, direct invite acceptance, room ending; hand queue, Q&A, upload/download bytes.');
  } finally { await browser.close(); }
}
run().catch(error=>{console.error(error.message); process.exitCode=1;});
