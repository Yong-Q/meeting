import test from "node:test";
import assert from "node:assert/strict";
import { parseInvite, selectTiles } from "./helpers.js";
const participants = Array.from({ length: 50 }, (_, i) => ({
  identity: String(i),
}));
test("share and speaker priority with bounded camera subscriptions", () => {
  assert.equal(
    selectTiles(participants, participants[28], "30", true, 0).tiles[0].screen,
    true,
  );
  assert.equal(
    selectTiles(participants, null, "30", true, 0).tiles[0].participant
      .identity,
    "30",
  );
  const view = selectTiles(participants, null, "30", false, 20);
  assert.equal(view.current, 8);
  assert.equal(view.tiles.length, 2);
  const visible = new Set();
  for (let i = 0; i < view.pages; i++)
    for (const tile of selectTiles(participants, null, "", false, i).tiles)
      visible.add(tile.participant.identity);
  assert.equal(visible.size, 50);
});
test("invites bind to origin and require an invitation secret", () => {
  assert.deepEqual(parseInvite("?room=a&invite=b", "https://localhost"), {
    room: "a",
    invite: "b",
  });
  assert.throws(() =>
    parseInvite(
      "https://outside.example/?room=a&invite=b",
      "https://localhost",
    ),
  );
  assert.throws(() => parseInvite("?room=x", "https://localhost"));
});
