import { setupRecords } from './records.js';
import { Room, RoomEvent as E, Track } from "livekit-client";
import { parseInvite, selectTiles } from "./helpers.js";
import "./style.css";
import { createRoomTools } from "./room-tools.js";
import { setupSchedules } from "./schedules.js";
import { setupAccount } from "./account.js";

const $ = (id) => document.getElementById(id);
function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function button(label, action) {
  const node = el("button", label);
  node.type = "button";
  node.onclick = () => run(node, action);
  return node;
}
async function run(node, action) {
  node.disabled = true;
  try {
    await action();
  } catch (error) {
    notice(error.message || String(error));
  } finally {
    node.disabled = false;
  }
}
let noticeTimer;
function notice(message) {
  $("notice").textContent = message;
  $("notice").hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => ($("notice").hidden = true), 6500);
}
async function api(path, method = "GET", body, token) {
  const response = await fetch("/api/rooms" + path, {
    method,
    cache: "no-store",
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = Error(
      data.error || "服务器请求失败 (" + response.status + ")",
    );
    if (response.status === 401) void refreshAccount();
    error.status = response.status;
    throw error;
  }
  return data;
}
let session,
  room,
  mode = "create",
  pollTimer,
  polling = false,
  tab = "chat",
  page = 0,
  active = "",
  secret = "";
let state = {},
  panelSignature = "",
  generation = 0;
const previewTracks = new Map(),
  attachedVideos = new Map(),
  attachedAudio = new Map(),
  unsent = {};
const mobile = matchMedia("(max-width:750px)");
const roomApi = (path, method, body) =>
  api(
    "/" + encodeURIComponent(session.roomId) + path,
    method,
    body,
    session.sessionToken,
  );
const tools = createRoomTools({el, button, roomApi, getSession: () => session, refresh, notice});
function updateTime() {
  const now = new Date();
  $("clock").textContent = now.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
  });
  $("authTime").textContent = $("clock").textContent;
  $("hourHand").style.transform = `rotate(${now.getHours() * 30 + now.getMinutes() / 2}deg)`;
  $("minuteHand").style.transform = `rotate(${now.getMinutes() * 6}deg)`;
  $("today").textContent = $("authDate").textContent = now.toLocaleDateString("zh-CN", {
    month: "long",
    day: "numeric",
    weekday: "long",
  });
}
updateTime();
setInterval(updateTime, 10000);
function setMode(next) {
  mode = next;
  const create = mode === "create";
  $("createTab").setAttribute("aria-pressed", create);
  $("joinTab").setAttribute("aria-pressed", !create);
  $("titleLabel").hidden = $("keyDetails").hidden = !create;
  $("inviteLabel").hidden = create;
  $("topic").required = create;
  $("inviteInput").required = !create;
  $("enter").textContent = create ? "创建并进入会议" : "加入会议";
}
$("createTab").onclick = () => setMode("create");
$("joinTab").onclick = () => setMode("join");
if (location.search.includes("room=")) {
  $("inviteInput").value = location.href;
  setMode("join");
}
let account = null;
function avatar() {
  $("avatar").textContent = $("name").value.trim().slice(0, 2) || "我";
}
$("name").oninput = avatar;
avatar();
function stopPreview() {
  for (const track of previewTracks.values()) track.stop();
  previewTracks.clear();
  $("preview").srcObject = null;
  $("preview").hidden = true;
  for (const [id, title] of [
    ["preMic", "麦克风"],
    ["preCam", "摄像头"],
  ]) {
    $(id).textContent = title + "关";
    $(id).setAttribute("aria-pressed", "false");
  }
}
for (const [id, kind, label] of [
  ["preMic", "audio", "麦克风"],
  ["preCam", "video", "摄像头"],
]) {
  $(id).onclick = () =>
    run($(id), async () => {
      const old = previewTracks.get(kind);
      if (old) {
        old.stop();
        previewTracks.delete(kind);
      } else {
        if (!navigator.mediaDevices)
          throw Error("请使用受信任的 HTTPS 地址访问摄像头和麦克风");
        const stream = await navigator.mediaDevices.getUserMedia({
          [kind]: true,
        });
        if (!account || session || $("enter").disabled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        previewTracks.set(kind, stream.getTracks()[0]);
      }
      const enabled = previewTracks.has(kind);
      if (kind === "video") {
        $("preview").hidden = !enabled;
        $("preview").srcObject = enabled
          ? new MediaStream([previewTracks.get(kind)])
          : null;
      }
      $(id).textContent = label + (enabled ? "开" : "关");
      $(id).setAttribute("aria-pressed", enabled);
    });
}
function inviteUrl() {
  const url = new URL(location.pathname, location.origin);
  url.searchParams.set("room", session.roomId);
  url.searchParams.set("invite", session.invite);
  return url.href;
}
$("invite").onclick = () =>
  run($("invite"), async () => {
    const url = inviteUrl();
    try {
      await navigator.clipboard.writeText(url);
      notice("邀请链接已复制");
    } catch {
      prompt("复制此邀请链接", url);
    }
  });
function saveSession(data) {
  sessionStorage.setItem("meeting-session", JSON.stringify({ ...data, accountId: account?.id }));
}
$("entryForm").onsubmit = (event) => {
  event.preventDefault();
  run($("enter"), async () => {
    const name = $("name").value.trim();
    if (!name) throw Error("请填写姓名");
    if (!account) throw Error("请先登录账号");
    const accountId = account.id;
    const path =
      mode === "join"
        ? parseInvite($("inviteInput").value.trim(), location.origin)
        : null;
    if (path?.sid) {
      const target = new URL(location.pathname,location.origin);
      target.searchParams.set('sid',path.sid);
      target.searchParams.set('invite',path.invite);
      location.assign(target.href);
      return;
    }
    const data = path
      ? await api("/" + encodeURIComponent(path.room) + "/join", "POST", {
          name,
          invite: path.invite,
        })
      : await api("", "POST", {
          name,
          title: $("topic").value.trim(),
          createKey: $("createKey").value,
        });
    if (account?.id !== accountId) return;
    $("createKey").value = "";
    saveSession(data);
    await enterMeeting(data);
  });
};
function cleanTracks(map) {
  for (const [, linked] of map) {
    linked.track.detach(linked.node);
    linked.node.remove();
  }
  map.clear();
}
function leave(message, forget = true) {
  ++generation;
  clearTimeout(pollTimer);
  const old = room;
  room = null;
  session = null;
  old?.removeAllListeners();
  old?.disconnect();
  tools.reset();
  cleanTracks(attachedVideos);
  cleanTracks(attachedAudio);
  if (forget) sessionStorage.removeItem("meeting-session");
  state = {};
  stateEtag = "";
  page = 0;
  active = "";
  tab = "chat";
  secret = "";
  panelSignature = "";
  polling = false;
  for (const key of Object.keys(unsent)) delete unsent[key];
  $("gallery").replaceChildren();
  $("panel").replaceChildren();
  $("deviceDialog").close();
  $("meeting").hidden = true;
  $("lobby").hidden = !account;
  showResume();
  if (message) notice(message);
}
$("leave").onclick = () => {
  if (session && hasRaisedHand()) void roomApi("/hand","POST",{raised:false}).catch(() => {});
  if (session?.role === "host") {
    leave("已离开会议。在此窗口可重新进入并继续主持。", false);
  } else {
    leave();
  }
};
$("end").onclick = () =>
  run($("end"), async () => {
    if (confirm("结束会议并让所有成员离开？")) {
      await roomApi("/end", "POST", {});
      leave("会议已结束");
    }
  });
function onlineHands() {
  const ids = new Set(room ? participants().map(p => p.identity) : []);
  return (state.hands || []).filter(member => ids.has(member.identity));
}
function hasRaisedHand() {
  return (state.hands || []).some(member => member.identity === session?.identity);
}
function renderHand() {
  const raised = hasRaisedHand();
  $("raiseHand").textContent = raised ? "放下手" : "举手";
  $("raiseHand").setAttribute("aria-pressed", raised);
  const count = $("handCount");
  if (count) {
    const total = onlineHands().length;
    count.hidden = !total;
    count.textContent = String(total);
    count.title = "当前举手人数";
  }
}
$("raiseHand").onclick = () => run($("raiseHand"),async () => {
  await roomApi("/hand","POST",{raised:!hasRaisedHand()});
  await refresh();
});
function renderControls() {
  if (!room) return;
  const lp = room.localParticipant;
  for (const [id, flag, on, off] of [
    ["mic", lp.isMicrophoneEnabled, "麦克风开", "麦克风关"],
    ["camera", lp.isCameraEnabled, "摄像头开", "摄像头关"],
    ["share", lp.isScreenShareEnabled, "停止共享", "共享屏幕"],
  ]) {
    $(id).setAttribute("aria-pressed", Boolean(flag));
    $(id).textContent = flag ? on : off;
  }
  $("share").hidden = !navigator.mediaDevices?.getDisplayMedia;
  $("play").hidden = room.canPlaybackAudio;
}
for (const [id, fn, flag] of [
  ["mic", "setMicrophoneEnabled", "isMicrophoneEnabled"],
  ["camera", "setCameraEnabled", "isCameraEnabled"],
  ["share", "setScreenShareEnabled", "isScreenShareEnabled"],
]) {
  $(id).onclick = () =>
    run($(id), async () => {
      await room.localParticipant[fn](!room.localParticipant[flag]);
      scheduleGallery();
      renderControls();
    });
}
$("play").onclick = () => run($("play"), () => room.startAudio());
$("settings").onclick = () =>
  run($("settings"), async () => {
    const options = $("deviceOptions");
    options.replaceChildren();
    $("deviceDialog").showModal();
    for (const [kind, label] of [
      ["audioinput", "麦克风"],
      ["videoinput", "摄像头"],
      ["audiooutput", "扬声器"],
    ]) {
      if (
        kind === "audiooutput" &&
        !("setSinkId" in HTMLMediaElement.prototype)
      )
        continue;
      const devices = await Room.getLocalDevices(kind, false);
      if (!devices.length) continue;
      const wrap = el("label", label),
        sel = el("select");
      devices.forEach((d, i) => {
        const item = el("option", d.label || label + " " + (i + 1));
        item.value = d.deviceId;
        sel.append(item);
      });
      sel.value = room.getActiveDevice(kind) || devices[0].deviceId;
      sel.onchange = () =>
        run(sel, () => room.switchActiveDevice(kind, sel.value));
      wrap.append(sel);
      options.append(wrap);
    }
    if (!options.childElementCount)
      options.textContent = "暂无可用设备，请检查系统设备权限。";
  });
$("closeDevices").onclick = () => $("deviceDialog").close();
let frame = 0;
function scheduleGallery() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    renderGallery();
  });
}
mobile.addEventListener("change", () => {
  page = 0;
  scheduleGallery();
});
function participants() {
  return [room.localParticipant, ...room.remoteParticipants.values()];
}
function renderGallery() {
  if (!room) return;
  const people = participants();
  const share = people.find((p) =>
    p.getTrackPublication(Track.Source.ScreenShare),
  );
  const view = selectTiles(people, share, active, mobile.matches, page);
  page = view.current;
  const desired = new Set(),
    videoUsed = new Set(),
    audioUsed = new Set();
  const fragment = document.createDocumentFragment();
  for (const { participant: p, screen } of view.tiles) {
    const pub = p.getTrackPublication(
      screen ? Track.Source.ScreenShare : Track.Source.Camera,
    );
    const tile = el("div", null, "tile" + (screen ? " share" : ""));
    tile.append(el("span", (p.name || "成员").slice(0, 2), "initial"));
    if (pub) {
      desired.add(pub.trackSid);
      if (pub.track && !pub.isMuted) {
        const key = pub.trackSid;
        let link = attachedVideos.get(key);
        if (link?.track !== pub.track) {
          if (link) link.track.detach(link.node);
          const node = pub.track.attach();
          node.playsInline = true;
          node.muted = true;
          link = { track: pub.track, node };
          attachedVideos.set(key, link);
        }
        videoUsed.add(key);
        tile.append(link.node);
      }
    }
    tile.append(
      el(
        "small",
        (p.name || "成员") +
          (p.isLocal ? " · 我" : "") +
          (screen ? " · 共享屏幕" : ""),
      ),
    );
    fragment.append(tile);
  }
  $("gallery").replaceChildren(fragment);
  for (const p of room.remoteParticipants.values())
    for (const pub of p.trackPublications.values()) {
      const audio = pub.kind === Track.Kind.Audio;
      const want = audio || desired.has(pub.trackSid);
      if (pub.isDesired !== want) pub.setSubscribed(want);
      if (audio && pub.track) {
        audioUsed.add(pub.trackSid);
        const link = attachedAudio.get(pub.trackSid);
        if (link?.track !== pub.track) {
          if (link) {
            link.track.detach(link.node);
            link.node.remove();
          }
          const node = pub.track.attach();
          $("sounds").append(node);
          attachedAudio.set(pub.trackSid, { track: pub.track, node });
        }
      }
    }
  for (const [map, used] of [
    [attachedVideos, videoUsed],
    [attachedAudio, audioUsed],
  ]) {
    for (const [key, link] of map)
      if (!used.has(key)) {
        link.track.detach(link.node);
        link.node.remove();
        map.delete(key);
      }
  }
  const pager = $("pager");
  pager.replaceChildren();
  if (view.pages > 1) {
    const prev = button("上一页", () => {
        --page;
        scheduleGallery();
      }),
      next = button("下一页", () => {
        ++page;
        scheduleGallery();
      });
    prev.disabled = page === 0;
    next.disabled = page === view.pages - 1;
    pager.append(prev, el("span", page + 1 + " / " + view.pages), next);
  }
  renderControls();
  renderHand();
  if (tab === "members") renderPanel();
}
const tabNames = {
  chat: "聊天",
  notes: "笔记",
  members: "成员",
  questions: "问答",
  files: "文件",
  ai: "AI 接口",
};
function renderTabs() {
  const tabs = $("sideTabs");
  tabs.replaceChildren();
  for (const [key, title] of Object.entries(tabNames)) {
    if (key === "ai" && session.role !== "host") continue;
    const node = button(title, () => {
      tab = key;
      panelSignature = "";
      renderTabs();
      renderPanel();
    });
    node.setAttribute("aria-pressed", key === tab);
    if (key === "members") {
      const count = el("span", "", "hand-count");
      count.id = "handCount";
      count.setAttribute("aria-hidden", "true");
      node.append(count);
    }
    tabs.append(node);
  }
  renderHand();
}
function renderPanel() {
  if (!room || !session) return;
  const panel = $("panel");
  const data =
    tab === "members"
      ? [participants().map((p) => [p.identity, p.name]), state.hands]
      : tab === "ai"
        ? [state.keys, state.drafts, secret]
        : state[tab];
  const signature = JSON.stringify([tab, data]);
  if (signature === panelSignature) return;
  panelSignature = signature;
  if (
    (tab === "chat" || tab === "notes") &&
    panel.dataset.tab === tab &&
    panel.querySelector(".feed")
  ) {
    populateFeed(panel.querySelector(".feed"));
    return;
  }
  panel.replaceChildren();
  panel.dataset.tab = tab;
  if (tab === "files") {
    tools.files(panel, state.files || []);
  } else if (tab === "questions") {
    tools.questions(panel, state.questions || []);
  } else if (tab === "members") {
    if (session.role === "host") {
      const form = el("form",null,"invite-person");
      const label = el("label","按用户名邀请");
      const input = el("input");
      input.id = "inviteUsername";
      input.placeholder = "已注册的用户名";
      input.autocomplete = "off";
      input.maxLength = 32;
      input.required = true;
      input.value = unsent.inviteUsername || "";
      input.oninput = () => { unsent.inviteUsername = input.value; };
      const submit = el("button","发送邀请");
      submit.type = "submit";
      label.append(input);
      form.append(label, submit);
      form.onsubmit = event => {
        event.preventDefault();
        run(submit, async () => {
          const username = input.value.trim();
          await roomApi("/invitations","POST",{username});
          if (input.value.trim() === username) {
            input.value = "";
            unsent.inviteUsername = "";
          }
          notice("已发送入会邀请");
        });
      };
      panel.append(form);
    }
    tools.hands(panel,onlineHands());
    const feed = el("div", null, "feed");
    for (const p of participants()) {
      const line = el("article", null, "person");
      line.append(el("span", (p.name || "成员") + (p.isLocal ? " · 我" : "")));
      if (session.role === "host" && !p.isLocal)
        line.append(
          button("移出", async () => {
            if (confirm("将此成员移出会议？"))
              await roomApi("/remove", "POST", { identity: p.identity });
          }),
        );
      feed.append(line);
    }
    panel.append(feed);
  } else if (tab === "ai") {
    const feed = el("div", null, "feed");
    for (const draft of state.drafts || []) {
      const block = el("article");
      block.append(
        el("small", draft.status === "approved" ? "已发布" : "待审核草稿"),
        el("p", draft.text),
      );
      if (draft.status !== "approved")
        block.append(
          button("发布到会议笔记", async () => {
            await roomApi(
              "/drafts/" + encodeURIComponent(draft.id) + "/approve",
              "POST",
              {},
            );
            await refresh();
          }),
        );
      feed.append(block);
    }
    if (!feed.childElementCount)
      feed.append(el("p", "还没有 AI 草稿", "muted"));
    panel.append(el("h3", "纪要草稿"), feed, el("h3", "接口授权"));
    for (const key of state.keys || []) {
      const line = el("div", null, "person");
      line.append(
        el("span", key.label),
        button("撤销", async () => {
          if (confirm("撤销此密钥？")) {
            await roomApi("/keys/" + encodeURIComponent(key.id), "DELETE");
            secret = "";
            await refresh();
          }
        }),
      );
      panel.append(line);
    }
    const form = el("form"),
      label = el("label", "密钥名称"),
      input = el("input");
    input.required = true;
    input.maxLength = 80;
    input.value = "会议助手";
    label.append(input);
    form.append(label);
    const scopes = [
      ["read:chat", "读聊天"],
      ["read:notes", "读笔记"],
      ["write:drafts", "写草稿"],
    ];
    const checks = el("div", null, "checks");
    for (const [value, title] of scopes) {
      const item = el("label"),
        checkbox = el("input");
      checkbox.type = "checkbox";
      checkbox.checked = true;
      checkbox.value = value;
      item.append(checkbox, document.createTextNode(title));
      checks.append(item);
    }
    const submit = el("button", "生成密钥");
    form.append(checks, submit);
    form.onsubmit = (e) => {
      e.preventDefault();
      run(submit, async () => {
        const selected = [...checks.querySelectorAll(":checked")].map(
          (n) => n.value,
        );
        if (!selected.length) throw Error("请选择至少一项权限");
        const data = await roomApi("/keys", "POST", {
          label: input.value.trim(),
          scopes: selected,
        });
        secret = data.token;
        await refresh();
        renderPanel();
      });
    };
    panel.append(form);
    if (secret) {
      const box = el("div", null, "secret");
      box.append(
        el("small", "请保存此密钥"),
        el("p", secret),
        button("隐藏", () => {
          secret = "";
          renderPanel();
        }),
      );
      panel.append(box);
    }
  } else {
    const feed = el("div", null, "feed");
    panel.append(feed);
    populateFeed(feed);
    const form = el("form"),
      field = el("textarea"),
      submit = el(
        "button",
        tab === "chat" ? "发送消息" : "添加笔记",
        "primary",
      );
    const currentTab = tab;
    field.required = true;
    field.maxLength = currentTab === "chat" ? 2000 : 8000;
    field.placeholder =
      currentTab === "chat" ? "给所有人发消息…" : "记录会议要点…";
    field.setAttribute("aria-label", field.placeholder);
    field.value = unsent[currentTab] || "";
    field.oninput = () => {
      unsent[currentTab] = field.value;
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      run(submit, async () => {
        const text = field.value.trim();
        if (!text) return;
        await roomApi("/" + currentTab, "POST", { text });
        if (field.value.trim() === text) {
          field.value = "";
          unsent[currentTab] = "";
        }
        await refresh();
      });
    };
    form.append(field, submit);
    panel.append(form);
  }
}
function populateFeed(feed) {
  const bottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 20;
  feed.replaceChildren();
  for (const item of state[tab] || []) {
    const block = el("article");
    block.append(el("small", item.name || "会议纪要"), el("p", item.text));
    feed.append(block);
  }
  if (!feed.childElementCount)
    feed.append(
      el("p", tab === "chat" ? "暂无聊天消息" : "暂无会议笔记", "muted"),
    );
  if (bottom) feed.scrollTop = feed.scrollHeight;
}
let lastRefresh = 0,
  stateEtag = "";
async function refresh() {
  if (!session) return;
  const expected = generation,
    sequence = ++lastRefresh;
  const response = await fetch(
    "/api/rooms/" + encodeURIComponent(session.roomId) + "/state",
    {
      cache: "no-store",
      headers: {
        Authorization: "Bearer " + session.sessionToken,
        ...(stateEtag ? { "If-None-Match": stateEtag } : {}),
      },
    },
  );
  if (response.status === 304) return;
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(Error(body.error || "会议记录同步失败"), {
      status: response.status,
    });
  }
  const next = await response.json();
  if (expected !== generation || sequence !== lastRefresh) return;
  if (next.ended) {
    leave("会议已结束");
    return;
  }
  stateEtag = response.headers.get("ETag") || "";
  state = next;
  renderHand();
  renderPanel();
}
async function poll(expected) {
  if (!session || generation !== expected) return;
  try {
    await refresh();
    polling = false;
  } catch (err) {
    if (generation !== expected) return;
    if ([401, 403, 404, 410].includes(err.status)) {
      if (err.status === 401) void refreshAccount();
      leave(err.message);
      return;
    }
    if (!polling) notice("会议记录同步中断，正在重试");
    polling = true;
  }
  if (generation === expected && session)
    pollTimer = setTimeout(() => poll(expected), 3000);
}
async function enterMeeting(data) {
  const mic = previewTracks.has("audio"),
    camera = previewTracks.has("video");
  stopPreview();
  session = data;
  const expected = ++generation;
  const current = new Room({ adaptiveStream: true, dynacast: true });
  room = current;
  $("roomTitle").textContent = data.title;
  $("lobby").hidden = true;
  $("meeting").hidden = false;
  $("end").hidden = data.role !== "host";
  $("connection").textContent = "正在连接";
  renderHand();
  renderTabs();
  renderPanel();
  for (const event of [
    E.ParticipantConnected,
    E.ParticipantDisconnected,
    E.ParticipantNameChanged,
    E.TrackPublished,
    E.TrackUnpublished,
    E.TrackSubscribed,
    E.TrackUnsubscribed,
    E.TrackMuted,
    E.TrackUnmuted,
    E.LocalTrackPublished,
    E.LocalTrackUnpublished,
    E.AudioPlaybackStatusChanged,
  ])
    current.on(event, scheduleGallery);
  current.on(E.ActiveSpeakersChanged, (speakers) => {
    if (mobile.matches && speakers[0] && active !== speakers[0].identity) {
      active = speakers[0].identity;
      if (page === 0) scheduleGallery();
    }
  });
  current.on(
    E.Reconnecting,
    () => ($("connection").textContent = "网络中断，正在重连"),
  );
  current.on(E.Reconnected, () => {
    $("connection").textContent = "已连接";
    scheduleGallery();
  });
  let connected = false;
  current.on(E.Disconnected, async () => {
    if (room === current && connected) {
      try {
        const latest = await roomApi("/state");
        if (room !== current) return;
        if (latest.ended) {
          leave("主持人已结束会议");
          return;
        }
      } catch (err) {
        if (room !== current) return;
        if ([401, 403, 404, 410].includes(err.status)) {
          leave("已离开会议");
          return;
        }
      }
      leave("连接已断开，可以重新加入会议", false);
    }
  });
  try {
    await current.connect(data.livekitUrl, data.livekitToken, {
      autoSubscribe: false,
    });
    if (generation !== expected) {
      await current.disconnect();
      return;
    }
    connected = true;
    $("connection").textContent = "已连接";
    scheduleGallery();
    void poll(expected);
    const outcomes = await Promise.allSettled([
      ...(camera ? [current.localParticipant.setCameraEnabled(true)] : []),
      ...(mic ? [current.localParticipant.setMicrophoneEnabled(true)] : []),
    ]);
    if (outcomes.some((r) => r.status === "rejected"))
      notice("已入会，部分设备未能开启，请检查设备权限");
    renderControls();
  } catch (err) {
    if (generation === expected) {
      leave(null, false);
      showResume();
      throw Error("连接媒体服务失败，可点击“重新进入会议”重试。" + err.message);
    }
  }
}
const resume = button("重新进入会议", async () => {
  const saved = JSON.parse(sessionStorage.getItem("meeting-session") || "null");
  if (!saved) return;
  try {
    const fresh = await api(
      "/" + encodeURIComponent(saved.roomId) + "/token",
      "POST",
      {},
      saved.sessionToken,
    );
    const updated = { ...saved, ...fresh };
    saveSession(updated);
    await enterMeeting(updated);
  } catch (err) {
    if ([401, 403, 404, 410].includes(err.status)) {
      sessionStorage.removeItem("meeting-session");
      showResume();
    }
    throw err;
  }
});
resume.className = "resume";
$("entryForm").after(resume);
function showResume() {
  try {
    const saved = JSON.parse(
      sessionStorage.getItem("meeting-session") || "null",
    );
    const invited = new URL(location.href).searchParams.get("room");
    resume.hidden =
      !account || !saved || (saved.accountId && saved.accountId !== account.id) ||
      (saved.role !== "host" && Boolean(invited && invited !== saved.roomId));
    if (saved) resume.textContent = "重新进入会议 · " + saved.title;
  } catch {
    resume.hidden = true;
  }
}
const openMeeting = {
  onEnter: async data => {
    if (!account || session) return;
    saveSession(data);
    await enterMeeting(data);
  },
  notice,
};
const closeRecords=setupRecords(openMeeting);
const notifyScheduleAccount=setupSchedules(openMeeting);
const refreshAccount = setupAccount({
  onNotice: notice,
  isMeeting: () => !!room,
  onChange(user, previous) {
    account = user;
    if (previous?.id !== user?.id) closeRecords();
    if (previous && previous.id !== user?.id) {
      stopPreview();
      leave();
      $("createKey").value = "";
      $("topic").value = "即时会议";
      $("inviteInput").value = location.search.includes("invite=") ? location.href : "";
    }
    if (user && previous?.id !== user.id) {
      $("name").value = user.displayName || user.username;
      avatar();
    }
    $("lobby").hidden = !user || !!room;
    notifyScheduleAccount(user);
    showResume();
  },
});
window.addEventListener("pagehide", stopPreview);
