const field = document.querySelector('input')
const button = document.querySelector('button')
const notice = document.querySelector('#notice')
window.settings.read().then(state => { field.value = state.saved; notice.textContent = state.notice })
document.querySelector('form').addEventListener('submit', async event => {
  event.preventDefault()
  button.disabled = true
  notice.textContent = '正在连接…'
  try { await window.settings.connect(field.value) }
  catch { notice.textContent = '请填写有效的 HTTPS 地址。' }
  finally { button.disabled = false }
})
