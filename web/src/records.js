function el(tag, text) {
  const node=document.createElement(tag);
  if (text!==undefined) node.textContent=text;
  return node;
}
async function fetchRecord(path='', method='GET') {
  const result=await fetch('/api/records'+path,{
    method,credentials:'same-origin',cache:'no-store',
    ...(method==='POST'?{headers:{'Content-Type':'application/json'},body:'{}'}:{})
  });
  const data=await result.json();
  if (!result.ok) throw Error(data.error || '会议记录加载失败');
  return data;
}
export function setupRecords({onEnter,notice}) {
  const trigger=document.querySelector('#openRecords');
  const dialog=el('dialog'); dialog.className='records-dialog';
  const main=el('div'), top=el('div'); top.className='records-controls';
  dialog.append(top,main); document.body.append(dialog);
  let epoch=0;
  dialog.addEventListener('close',()=>{++epoch; main.replaceChildren();top.replaceChildren();});
  function control(title,fn) {
    const button=el('button',title); button.type='button';
    button.onclick=async()=>{
      button.disabled=true;
      try {await fn();} catch(err) {notice(err.message);}
      finally {button.disabled=false;}
    };
    return button;
  }
  function buttons(back) {
    top.replaceChildren();
    if (back) top.append(control('返回记录列表',list));
    top.append(control('关闭',()=>dialog.close()));
  }
  async function list() {
    const revision=++epoch;
    buttons(false); main.replaceChildren(el('h2','我的会议记录'),el('p','正在读取…'));
    const {records}=await fetchRecord();
    if (revision!==epoch || !dialog.open) return;
    main.replaceChildren(el('h2','我的会议记录'));
    if (!records.length) main.append(el('p','参加会议后，可以在这里查看会议资料。'));
    for (const row of records) {
      const line=el('article');line.className='record-line';
      const name=el('div');name.append(el('strong',row.title),el('small',row.ended?'已结束':'进行中'));
      line.append(name,control('查看记录',()=>detail(row.id)));main.append(line);
    }
  }
  async function detail(id) {
    const revision=++epoch;
    const record=await fetchRecord('/'+id);
    if (revision!==epoch || !dialog.open) return;
    buttons(true);main.replaceChildren(el('h2',record.title));
    if (!record.ended) main.append(control('在此设备入会', async()=>{
      const data=await fetchRecord('/'+id+'/enter','POST');
      dialog.close(); await onEnter(data);
    }));
    for (const [title,entries] of [['共享文件',record.files],['会议笔记',record.notes],['问答',record.questions],['聊天',record.chat]]) {
      const section=el('section'); section.append(el('h3',title+' · '+entries.length));
      for (const entry of entries) {
        if (title==='共享文件') {
          const link=el('a',entry.name);link.href='/api/records/'+id+'/files/'+entry.id;
          link.download=entry.name; section.append(link);
        } else {
          section.append(el('p',entry.name+'　'+entry.text));
          if (entry.answer) section.append(el('p',(entry.answeredBy || '主持人')+' 回复　'+entry.answer));
        }
      }
      main.append(section);
    }
  }
  trigger.onclick=async()=>{
    dialog.showModal();try {await list();} catch(err) {main.replaceChildren(el('p',err.message));}
  };
  return ()=>{if (dialog.open) dialog.close();};
}
