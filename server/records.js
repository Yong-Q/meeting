function deny(status, message) {
  throw Object.assign(new Error(message), {status});
}

function membership(room, account) {
  let member;
  for (const value of Object.values(room.members)) {
    if (value.accountId !== account.id) continue;
    member = value;
    if (value.role === 'host') break;
  }
  return member;
}

function overview(room, member) {
  return {id:room.id, title:room.title, ended:room.ended, role:member.role,
    date:room.createdAt || room.schedule?.startsAt || room.chat[0]?.createdAt || null};
}

// Membership and all material are checked against the server's current room data on each device.
export function recordRoutes({store, accounts, attachments, credentials, member, send}) {
  return async (req,res,url) => {
    const account=accounts.required(req);
    if (url === '/api/records' && req.method === 'GET') {
      const records=[];
      for (const id of store.roomIds()) {
        const room=store.read(id);
        const access=membership(room, account);
        if (access) records.push(overview(room, access));
      }
      records.sort((a,b)=>(b.date || '').localeCompare(a.date || ''));
      return send(res,{records});
    }
    const parts = /^\/api\/records\/([a-f0-9]{24})(?:\/(enter|files\/([a-f0-9-]{36})))?$/.exec(url);
    if (!parts) deny(404,'找不到会议记录');
    const [,id,route,file] = parts;
    const room=store.read(id);
    const access=membership(room,account);
    if (!access) deny(403,'只有本场成员可查看或进入');
    if (!route && req.method==='GET') {
      return send(res,{...overview(room,access),chat:room.chat, notes:room.notes,
        questions:room.questions || [],files:room.files || []});
    }
    if (file && req.method==='GET') return attachments.download(room,file,res);
    if (route==='enter' && req.method==='POST') {
      if (room.ended) deny(410,'会议已结束');
      const record=member(account.displayName,access.role,account.id);
      const data=await credentials(room,record);
      store.change(id,current=>{
        const latest=membership(current,account);
        if (current.ended) deny(410,'会议已结束');
        if (!latest || latest.role!==access.role) deny(403,'参会权限已变更');
        current.members[record.key]=record.value;
      });
      return send(res,data);
    }
    deny(405,'请求方法无效');
  };
}
