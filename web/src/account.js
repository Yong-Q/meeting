const field = (id) => document.getElementById(id);

async function request(action, payload) {
  const response = await fetch('/api/auth/' + action, {
    method: payload === undefined ? 'GET' : 'POST',
    cache: 'no-store',
    credentials: 'same-origin',
    headers: payload === undefined ? {} : { 'Content-Type': 'application/json' },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(data.error || '账号服务暂时无法连接，请重试');
  return data;
}

function errorText(id, message = '') {
  field(id).textContent = message;
  field(id).hidden = !message;
}

function validatePassword(value, confirmation) {
  const length = [...value].length;
  if (length < 10 || length > 128) throw Error('密码长度须为 10 至 128 个字符');
  if (value !== confirmation) throw Error('两次输入的密码不一致');
}

export function setupAccount({onChange, onNotice, isMeeting}) {
  let current = null;
  let create = false;
  let revision = 0;
  const dialog = field('profileDialog');

  function apply(user) {
    const old = current;
    current = user;
    field('accountGate').hidden = !!user;
    field('accountMenu').hidden = !user;
    field('accountName').textContent = user?.displayName || '';
    field('accountInitial').textContent = Array.from(user?.displayName || '')[0] || '';
    if (!user || old?.id !== user.id) dialog.close();
    onChange(user, old);
  }
  async function synchronize() {
    const expected = ++revision;
    try {
      const data = await request('me');
      if (expected === revision) apply(data.user);
    } catch (error) {
      if (expected === revision && !current) errorText('authError', error.message);
    }
    return current;
  }
  function broadcast() {
    try { localStorage.setItem('meeting-account-updated', crypto.randomUUID()); } catch {}
  }
  function setMode(register) {
    create = register;
    field('authTitle').textContent = create ? '创建同席账号' : '登录同席';
    field('registerTab').setAttribute('aria-pressed', create);
    field('loginTab').setAttribute('aria-pressed', !create);
    field('authSubmit').textContent = create ? '注册并登录' : '登录';
    field('confirmField').hidden = field('displayNameField').hidden = !create;
    field('authConfirm').required = create;
    field('passwordHelp').hidden = create;
    field('passwordHelp').open = false;
    field('authUsername').placeholder = create ? '3–32 位字母、数字、下划线或短横线' : '输入用户名';
    field('authPassword').placeholder = create ? '至少 10 个字符' : '输入密码';
    field('authPassword').autocomplete = create ? 'new-password' : 'current-password';
    field('authPassword').value = field('authConfirm').value = '';
    const reveal = document.querySelector('[data-reveal]');
    field('authPassword').type = 'password';
    reveal.setAttribute('aria-pressed', false);
    reveal.textContent = '显示';
    reveal.setAttribute('aria-label', '显示密码');
    errorText('authError');
  }
  field('loginTab').onclick = () => setMode(false);
  field('registerTab').onclick = () => setMode(true);
  setMode(false);
  field('authInvite').hidden = !new URL(location.href).searchParams.has('invite');
  const reveal = document.querySelector('[data-reveal]');
  reveal.onclick = () => {
    const shown = field('authPassword').type === 'password';
    field('authPassword').type = shown ? 'text' : 'password';
    reveal.setAttribute('aria-pressed', shown);
    reveal.textContent = shown ? '隐藏' : '显示';
    reveal.setAttribute('aria-label', shown ? '隐藏密码' : '显示密码');
  };

  field('authForm').onsubmit = async event => {
    event.preventDefault();
    const submit = field('authSubmit');
    if (submit.disabled) return;
    submit.disabled = field('loginTab').disabled = field('registerTab').disabled = true;
    errorText('authError');
    try {
      if (!window.isSecureContext) throw Error('请使用管理员提供的 HTTPS 地址登录或注册');
      const username = field('authUsername').value.trim();
      const password = field('authPassword').value;
      const payload = {username, password};
      if (create) {
        if (!/^[a-z0-9_-]{3,32}$/i.test(username)) throw Error('用户名须为 3 至 32 位字母、数字、下划线或短横线');
        validatePassword(password, field('authConfirm').value);
        const displayName = field('authDisplayName').value.trim();
        if (displayName) payload.displayName = displayName;
      }
      const registration = create;
      await request(registration ? 'register' : 'login', payload);
      const data = await request('me');
      if (!data.user) {
        setMode(false);
        throw Error((registration ? '账号已创建。' : '') + '登录会话未保存，请使用 HTTPS 地址并允许本站 Cookie');
      }
      ++revision;
      field('authForm').reset();
      setMode(false);
      apply(data.user);
      broadcast();
      field('lobby').querySelector('button[aria-pressed="true"]')?.focus();
    } catch (error) { errorText('authError', error.message); }
    finally { submit.disabled = field('loginTab').disabled = field('registerTab').disabled = false; }
  };

  field('accountMenu').onclick = () => {
    if (!current) return;
    errorText('profileError');
    field('changePasswordForm').reset();
    field('passwordUsername').value = current.username;
    field('profileIdentity').textContent = current.displayName + ' · @' + current.username;
    dialog.showModal();
  };
  field('closeProfile').onclick = () => dialog.close();
  dialog.addEventListener('close', () => field('changePasswordForm').reset());
  field('changePasswordForm').onsubmit = async event => {
    event.preventDefault();
    errorText('profileError');
    field('changePassword').disabled = field('logout').disabled = true;
    try {
      validatePassword(field('newPassword').value, field('newPasswordConfirm').value);
      const data = await request('password', {
        currentPassword: field('currentPassword').value,
        newPassword: field('newPassword').value,
      });
      ++revision;
      apply(data.user);
      broadcast();
      dialog.close();
      onNotice('密码已更新，其他设备需重新登录');
    } catch (error) { errorText('profileError', error.message); }
    finally { field('changePassword').disabled = field('logout').disabled = false; }
  };
  field('logout').onclick = async () => {
    if (isMeeting() && !confirm('退出账号将离开当前会议，继续吗？')) return;
    field('changePassword').disabled = field('logout').disabled = true;
    try {
      await request('logout', {});
      ++revision;
      apply(null);
      broadcast();
      field('authUsername').focus();
    } catch (error) { errorText('profileError', error.message); }
    finally { field('changePassword').disabled = field('logout').disabled = false; }
  };
  window.addEventListener('storage', event => {
    if (event.key === 'meeting-account-updated') void synchronize();
  });
  window.addEventListener('pageshow', event => { if (event.persisted) void synchronize(); });
  void synchronize();
  return synchronize;
}
