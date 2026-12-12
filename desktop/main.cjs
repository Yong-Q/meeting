const { app, BrowserWindow, Menu, dialog, desktopCapturer, ipcMain, session } = require('electron')
const fs = require('node:fs/promises')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { serverAddress } = require('./address.cjs')

const setup = pathToFileURL(path.join(__dirname, 'setup.html')).href
let window, origin = '', saved = '', notice = ''
const configFile = () => path.join(app.getPath('userData'), 'server.json')
const isMeeting = url => {
  try { return !!origin && new URL(url).origin === origin } catch { return false }
}
async function configure(message = '') {
  origin = ''
  notice = message
  await window.loadURL(setup)
}
async function connect(input) {
  const target = serverAddress(input)
  origin = target.origin
  try {
    await window.loadURL(target.href)
    saved = target.origin
    await fs.writeFile(configFile(), JSON.stringify({ server: saved }))
  } catch {
    await configure('连接失败。请检查服务器地址、网络和证书后重试。')
  }
}

function configurePermissions(ses) {
  const allowed = (contents, permission, url) =>
    contents === window.webContents && isMeeting(contents.getURL()) &&
    isMeeting(url) && ['media','display-capture','clipboard-sanitized-write'].includes(permission)
  ses.setPermissionCheckHandler((contents, permission, url) => allowed(contents, permission, url))
  ses.setPermissionRequestHandler(async (contents, permission, done, details) => {
    if (!allowed(contents, permission, details.requestingUrl) || details.isMainFrame === false) return done(false)
    if (permission !== 'media') return done(true)
    const grant = await dialog.showMessageBox(window, {
      message: '允许此会议使用麦克风或摄像头？', detail: origin,
      buttons: ['允许', '取消'], cancelId: 1, defaultId: 1
    })
    done(grant.response === 0 && isMeeting(details.requestingUrl))
  })
  ses.setDisplayMediaRequestHandler(async (request, done) => {
    if (!request.userGesture || request.frame !== window.webContents.mainFrame || !isMeeting(request.securityOrigin)) return done({})
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen','window'], thumbnailSize: {width:0,height:0} })
      let choice
      const menu = Menu.buildFromTemplate([
        {label:'选择要共享的屏幕或窗口', enabled:false},
        ...sources.map(source => ({label:source.name.replaceAll('&','&&'), click:() => { choice = source }})),
        {type:'separator'}, {label:'取消'}
      ])
      menu.popup({window, callback:() => setImmediate(() => done(choice && isMeeting(request.securityOrigin) ? {video:choice} : {}))})
    } catch { done({}) }
  })
}

app.whenReady().then(async () => {
  window = new BrowserWindow({width:1220,height:810,minWidth:640,minHeight:480,title:'同席会议',
    webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,spellcheck:false,preload:path.join(__dirname,'preload.cjs')}})
  window.webContents.setWindowOpenHandler(() => ({action:'deny'}))
  for (const event of ['will-navigate','will-redirect']) {
    window.webContents.on(event, (e,url) => { if (!isMeeting(url)) e.preventDefault() })
  }
  configurePermissions(session.defaultSession)
  const fromSetup = e => e.sender === window.webContents && e.senderFrame === window.webContents.mainFrame && e.senderFrame.url === setup
  ipcMain.handle('setup-state', e => fromSetup(e) ? {saved,notice} : null)
  ipcMain.handle('connect-server', async (e,url) => {
    if (!fromSetup(e)) throw Error('请打开服务器设置')
    await connect(url)
  })
  Menu.setApplicationMenu(Menu.buildFromTemplate([{label:'会议', submenu:[
    {label:'服务器设置',accelerator:'Ctrl+,',click:() => configure()},
    {role:'reload',label:'重新加载'}, {type:'separator'}, {role:'quit',label:'退出'}
  ]},{role:'editMenu',label:'编辑'},{role:'viewMenu',label:'视图'}]))
  try { saved = serverAddress(JSON.parse(await fs.readFile(configFile(),'utf8')).server).origin } catch {}
  if (saved) await connect(saved)
  else await configure()
})
app.on('window-all-closed', () => app.quit())
