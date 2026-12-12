import './schedules.css';

function element(tag, text, style) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (style) node.className = style;
  return node;
}
async function request(path = '', payload) {
  const response = await fetch(path.startsWith('/api/') ? path : '/api/schedules' + path, {
    credentials: 'same-origin', cache: 'no-store',
    method: payload === undefined ? 'GET' : 'POST',
    headers: payload === undefined ? {} : {'Content-Type':'application/json'},
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || '预约操作失败');
  return data;
}
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  month:'long', day:'numeric', weekday:'short', hour:'2-digit', minute:'2-digit'
});
const statusNames = { scheduled:'待开始', started:'进行中', cancelled:'已取消', ended:'已结束' };
function inviteURL(item) {
  const link = new URL(location.pathname, location.origin);
  link.searchParams.set('sid', item.id);
  link.searchParams.set('invite', item.invite);
  return link.href;
}

export function setupSchedules({onEnter,notice}) {
  const root = document.getElementById('schedules');
  const preview = document.getElementById('authInvite');
  const query = new URL(location.href).searchParams;
  const invited = query.get('sid'), secret = query.get('invite');
  let account = null, revision = 0, timer, lastView = null;
  function action(label, callback, style) {
    const node = element('button', label, style);
    node.type = 'button';
    node.onclick = async () => {
      node.disabled = true;
      try { await callback(); } catch (error) { notice(error.message); }
      finally { node.disabled = false; }
    };
    return node;
  }
  const heading = element('div', undefined, 'schedule-heading');
  const dialog = element('dialog', undefined, 'schedule-dialog');
  const form = element('form');
  const topic = element('input'), time = element('input'), key = element('input');
  topic.required = true; topic.maxLength = 120;
  time.type = 'datetime-local'; time.required = true;
  key.type = 'password'; key.autocomplete = 'off';
  function field(label, input) {
    const wrap = element('label', label); wrap.append(input); return wrap;
  }
  const error = element('p', '', 'schedule-error');
  error.setAttribute('role','alert');
  const submit = element('button','保存预约','primary'); submit.type = 'submit';
  const actions = element('div', undefined, 'schedule-actions');
  actions.append(action('取消',()=>dialog.close()), submit);
  const keyDetails = element('details'); keyDetails.append(element('summary','创建密钥（如需）'),field('创建密钥',key));
  form.append(element('h2','预约会议'),field('会议主题',topic),field('开始时间（本地时间）',time),keyDetails,error,actions);
  dialog.append(form); document.body.append(dialog);
  const list = element('div', undefined, 'schedule-list');
  heading.append(element('h2','我的预约'),action('预约会议', () => {
    form.reset(); error.textContent = '';
    const next = new Date(Date.now() + 3600000);
    next.setMinutes(0,0,0);
    time.value = new Date(next.getTime()-next.getTimezoneOffset()*60000).toISOString().slice(0,16);
    dialog.showModal(); topic.focus();
  },'schedule-create'));
  const inbox = element('section',undefined,'invitation-inbox');
  root.append(inbox, heading,list);
  const inviteDialog = element('dialog',undefined,'schedule-dialog');
  const inviteForm = element('form'), recipient = element('input');
  let inviteRoom;
  recipient.required=true; recipient.maxLength=32; recipient.autocomplete='off';
  const inviteError = element('p','','schedule-error');
  const sendButton = element('button','发送邀请','primary'); sendButton.type='submit';
  const controls = element('div',undefined,'schedule-actions');
  controls.append(action('返回',()=>inviteDialog.close()),sendButton);
  inviteForm.append(element('h2','邀请参会'),field('对方的用户名',recipient),inviteError,controls);
  inviteDialog.append(inviteForm); document.body.append(inviteDialog);
  inviteForm.onsubmit = async e => {
    e.preventDefault(); sendButton.disabled=true;
    try {
      await request('/api/rooms/'+encodeURIComponent(inviteRoom)+'/invitations',{username:recipient.value.trim()});
      inviteDialog.close(); notice('已发送，可在对方的会议大厅查看');
    } catch (err) { inviteError.textContent=err.message; }
    finally {sendButton.disabled=false;}
  };
  function showInvite(item) {
    inviteRoom=item.id; inviteForm.reset(); inviteError.textContent=''; inviteDialog.showModal(); recipient.focus();
  }
  async function copy(item) {
    const url = inviteURL(item);
    try { await navigator.clipboard.writeText(url); notice('预约邀请链接已复制'); }
    catch {
      const fallback=element('dialog',undefined,'schedule-dialog'), link=element('input');
      link.value=url; link.readOnly=true;
      fallback.append(field('复制预约邀请链接',link), action('完成',()=>fallback.close()));
      fallback.onclose=()=>fallback.remove();
      document.body.append(fallback); fallback.showModal(); link.select();
    }
  }
  function row(item, direct) {
    const card = element('article',undefined,'schedule-item');
    const detail = element('div',undefined,'schedule-detail');
    detail.append(element('strong', item.title), element('span', dateFormat.format(new Date(item.startsAt)) + ' · ' + (statusNames[item.status] || item.status)));
    card.append(detail);
    const buttons = element('div',undefined,'schedule-actions');
    const id = '/' + encodeURIComponent(item.id);
    const invite = item.invite || (direct ? secret : null);
    if (item.status === 'scheduled' || item.status === 'started') {
      if (item.role === 'host') {
        buttons.append(action('邀请参会',()=>showInvite(item)));
        buttons.append(action(item.status === 'scheduled' ? '开始会议' : '进入会议',async () => onEnter(await request(id+'/start',{}))));
        if (item.status === 'scheduled') buttons.append(action('取消预约',async () => {
          if (confirm('确定取消这场预约会议？')) { await request(id+'/cancel',{}); await refresh(); }
        }));
      } else {
        if (item.status === 'started') buttons.append(action('进入会议', async () => onEnter(await request(id+'/join',{invite}))));
        if (direct && !item.saved) buttons.append(action('加入我的预约', async () => {
          await request(id+'/save',{invite}); await refresh(); notice('已加入我的预约');
        }));
      }
      if (invite) buttons.append(action('复制邀请', () => copy({...item,invite})));
    }
    card.append(buttons); return card;
  }
  async function refresh() {
    const expected = ++revision;
    const [mine, direct, received] = await Promise.all([
      account ? request() : Promise.resolve({schedules:[]}),
      invited && secret ? request('/'+encodeURIComponent(invited)+'?invite='+encodeURIComponent(secret)).catch(() => null) : null,
      account ? request('/api/invitations') : {invitations:[]},
    ]);
    if (revision !== expected) return;
    const target = direct?.schedule;
    if (preview && invited) {
      preview.hidden = !invited || !!account;
      preview.textContent = target ? target.title + ' · ' + dateFormat.format(new Date(target.startsAt)) + ' · ' + (statusNames[target.status] || target.status)
        : invited ? '此预约邀请无效或已失效' : '';
    }
    if (!account) return;
    const items = mine.schedules;
    const invitations=received.invitations.filter(item=>['scheduled','started'].includes(item.status));
    const view=JSON.stringify([items,target,invitations]);
    if (view===lastView) return;
    lastView=view; inbox.replaceChildren(); list.replaceChildren();
    if (invitations.length) inbox.append(element('h2','收到的邀请'));
    for (const item of invitations) {
      const entry=element('article',undefined,'schedule-item'), details=element('div',undefined,'schedule-detail');
      const start=item.startsAt ? dateFormat.format(new Date(item.startsAt)) : '即时会议';
      details.append(element('strong',item.title),element('span',item.from+' 邀请你 · '+start+' · '+statusNames[item.status]));
      entry.append(details);
      if (item.status==='started') entry.append(action('接受并入会',async () => {
        const api=item.kind==='schedule' ? '/api/schedules/' : '/api/rooms/';
        await onEnter(await request(api+encodeURIComponent(item.id)+'/join',{invite:item.invite}));
      }));
      else if (!items.some(s=>s.id===item.id)) entry.append(action('加入我的预约',async () => {
        await request('/'+encodeURIComponent(item.id)+'/save',{invite:item.invite}); await refresh();
      }));
      inbox.append(entry);
    }
    if (target) {
      const saved = items.find(s => s.id === target.id);
      list.append(row({...target,...saved,saved:!!saved}, true));
    } else if (invited) list.append(element('p','此预约邀请无效或已失效。'));
    for (const item of items) if (item.id !== target?.id) list.append(row(item, false));
    if (!items.length && !invited) list.append(element('p','暂无预约会议','schedule-empty'));
  }
  form.onsubmit = async event => {
    event.preventDefault(); error.textContent = ''; submit.disabled = true;
    try {
      const startsAt = new Date(time.value);
      if (!(startsAt > new Date())) throw Error('请选择将来的开始时间');
      await request('',{ title:topic.value.trim(),startsAt:startsAt.toISOString(),createKey:key.value });
      key.value = ''; dialog.close(); await refresh(); notice('预约已保存，可以复制邀请链接');
    } catch (e) { error.textContent=e.message; }
    finally { submit.disabled=false; }
  };
  return user => {
    clearInterval(timer); account=user; lastView=null; root.hidden=!user; list.replaceChildren(); inbox.replaceChildren();
    if (!user) { dialog.close(); inviteDialog.close(); }
    refresh().catch(e=>notice(e.message));
    if (user) timer=setInterval(()=>{
      if (!document.hidden && !document.getElementById('lobby')?.hidden && !dialog.open) refresh().catch(()=>{});
    },5000);
  };
}
