export function parseInvite(value, origin) {
  const url = new URL(value, origin);
  const sid = url.searchParams.get("sid");
  const room = url.searchParams.get("room"),
    invite = url.searchParams.get("invite");
  if ((!room && !sid) || !invite || !["http:", "https:"].includes(url.protocol))
    throw Error("请输入完整的会议邀请链接");
  if (url.origin !== origin)
    throw Error("此会议在另一台服务器，请直接打开该邀请链接");
  return sid ? { sid, invite } : { room, invite };
}

export function selectTiles(participants, share, active, mobile, page) {
  const capacity = mobile ? 1 : 6;
  const items = [
    ...(share ? [{ participant: share, screen: true }] : []),
    ...participants.map((participant) => ({ participant, screen: false })),
  ];
  if (mobile && !share && active) {
    const index = items.findIndex(
      (item) => item.participant.identity === active,
    );
    if (index > 0) items.unshift(items.splice(index, 1)[0]);
  }
  const pages = Math.max(1, Math.ceil(items.length / capacity));
  const current = Math.min(Math.max(page, 0), pages - 1);
  return {
    tiles: items.slice(current * capacity, (current + 1) * capacity),
    pages,
    current,
  };
}
