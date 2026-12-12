function serverAddress(input) {
  const url = new URL(input.trim())
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username || url.password) throw Error('请输入有效的 HTTPS 会议地址')
  return url
}
module.exports = { serverAddress }
