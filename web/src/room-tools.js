const maxFile = 50 * 1024 * 1024;

function sizeLabel(size) {
  if (size < 1024) return size + ' B';
  if (size < 1024 * 1024) return Math.ceil(size / 1024) + ' KB';
  return (size / (1024 * 1024)).toFixed(1) + ' MB';
}

export function createRoomTools({el, button, roomApi, getSession, refresh, notice}) {
  let transfer = null;
  let transferInfo = '';
  const drafts = new Map();

  function progress(text) {
    transferInfo = text;
    const node = document.getElementById('fileStatus');
    if (node) node.textContent = text;
    const picker = document.getElementById('uploadFile');
    if (picker) picker.disabled = !!transfer;
    for (const item of document.querySelectorAll('.download-file')) item.disabled = !!transfer;
  }

  function sendFile(file, downloading = false) {
    if (transfer || !getSession()) return;
    if (!downloading && file.size > maxFile) {
      progress('文件超过 50 MB，请选择较小的文件');
      return;
    }
    const session = getSession();
    const base = '/api/rooms/' + encodeURIComponent(session.roomId) + '/files';
    const xhr = new XMLHttpRequest();
    transfer = xhr;
    const verb = downloading ? '下载' : '上传';
    xhr.open(downloading ? 'GET' : 'POST', downloading ? base + '/' + encodeURIComponent(file.id) : base + '?name=' + encodeURIComponent(file.name));
    xhr.setRequestHeader('Authorization', 'Bearer ' + session.sessionToken);
    if (downloading) xhr.responseType = 'blob';
    else xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    progress(verb + '中 · ' + file.name);
    (downloading ? xhr : xhr.upload).onprogress = event => {
      const total = event.lengthComputable ? event.total : file.size;
      const value = total ? Math.min(100, Math.round(100 * event.loaded / total)) + '%' : sizeLabel(event.loaded);
      progress(verb + ' ' + value + ' · ' + file.name);
    };
    function finish(text) {
      if (transfer !== xhr) return;
      transfer = null;
      progress(text);
      notice(text);
    }
    xhr.onerror = () => finish(verb + '失败，请检查网络后重试');
    xhr.onabort = () => finish('已取消' + verb);
    xhr.onload = async () => {
      if (getSession() !== session) return;
      if (xhr.status < 200 || xhr.status >= 300) {
        let error;
        try { error = JSON.parse(downloading ? await xhr.response.text() : xhr.responseText).error; } catch {}
        finish(error || verb + '失败（HTTP ' + xhr.status + '）');
        return;
      }
      if (downloading) {
        const url = URL.createObjectURL(xhr.response);
        const a = el('a');
        a.href = url;
        a.download = file.name;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
      finish((downloading ? '已开始保存' : '已共享') + ' · ' + file.name);
      if (!downloading) await refresh().catch(error => notice(error.message));
    };
    xhr.send(downloading ? null : file);
  }

  function files(panel, records) {
    const label = el('label','选择文件共享（每个最多 50 MB）');
    const input = el('input');
    input.id = 'uploadFile';
    input.type = 'file';
    input.onchange = () => {
      if (input.files[0]) sendFile(input.files[0]);
      input.value = '';
    };
    label.append(input);
    const status = el('p',transferInfo,'muted');
    status.id = 'fileStatus';
    status.setAttribute('role','status');
    const feed = el('div',null,'feed');
    for (const file of [...records].reverse()) {
      const row = el('article');
      const save = el('button','下载');
      save.type = 'button';
      save.onclick = () => sendFile(file,true);
      save.classList.add('download-file');
      row.append(el('p',file.name),el('small',file.author + ' · ' + sizeLabel(file.size)),save);
      feed.append(row);
    }
    if (!records.length) feed.append(el('p','还没有共享文件','muted'));
    panel.append(label,status,feed);
    progress(transferInfo);
  }

  function composer(label, key, action, submitText) {
    const form = el('form');
    const field = el('textarea');
    field.placeholder = label;
    field.setAttribute('aria-label',label);
    field.maxLength = 2000;
    field.required = true;
    field.value = drafts.get(key) || '';
    field.oninput = () => drafts.set(key,field.value);
    const send = el('button',submitText,'primary');
    send.type = 'submit';
    form.onsubmit = async event => {
      event.preventDefault();
      const text = field.value.trim();
      if (!text || send.disabled) return;
      send.disabled = true;
      try {
        await action(text);
        if (field.value.trim() === text) {
          field.value = '';
          drafts.delete(key);
        }
        await refresh();
      } catch (error) { notice(error.message); }
      finally { send.disabled = false; }
    };
    form.append(field,send);
    return form;
  }

  function questions(panel, records) {
    const feed = el('div',null,'feed');
    for (const question of [...records].reverse()) {
      const row = el('article',null,'question');
      row.append(el('small',question.name + (question.answer ? ' · 已回复' : ' · 待回复')),el('p',question.text));
      if (question.answer) {
        const answer = el('blockquote');
        answer.append(el('small',question.answeredBy || '主持人'),el('p',question.answer));
        row.append(answer);
      } else if (getSession().role === 'host') {
        row.append(composer('回复这条提问',question.id,text => roomApi('/questions/' + encodeURIComponent(question.id) + '/answer','POST',{text}), '回复'));
      }
      feed.append(row);
    }
    if (!records.length) feed.append(el('p','还没有提问','muted'));
    panel.append(feed,composer('向主持人提问…','ask',text => roomApi('/questions','POST',{text}), '提交提问'));
  }

  function hands(panel, records) {
    const queue = el('section',null,'hand-queue');
    queue.append(el('h3','举手队列 · ' + records.length));
    for (const [index, member] of records.entries()) {
      const row = el('div',null,'person');
      row.append(el('span',(index + 1) + '. ' + member.name));
      if (getSession().role === 'host') row.append(button('放下',async () => {
        await roomApi('/hand','POST',{raised:false,identity:member.identity});
        await refresh();
      }));
      queue.append(row);
    }
    panel.append(queue,el('h3','在线成员'));
  }
  function reset() {
    const active = transfer;
    transfer = null;
    active?.abort();
    transferInfo = '';
    drafts.clear();
  }
  return {files,questions,hands,reset};
}
