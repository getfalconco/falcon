// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/account/avatar.test.ts
// Pure checks of the profile photo rules and the monogram; nothing leaves the machine.
import assert from "node:assert/strict";
import { test } from "node:test";
import { AVATAR_MAX_BYTES, AVATAR_UPLOAD_MAX_BYTES, avatarPath, checkAvatar, checkAvatarPick, isOwnAvatarPath, monogram, squareCrop } from "./avatar";

const ID = "6c0c8e1a-3f1e-4d7a-9c55-2b8a8d1e0f42";

test("the picker takes any image up to 10MB", () => {
  assert.deepEqual(checkAvatarPick({ type: "image/png", size: 1 }), { ok: true });
  assert.deepEqual(checkAvatarPick({ type: "image/heic", size: 4_000_000 }), { ok: true });
  assert.deepEqual(checkAvatarPick({ type: "IMAGE/JPEG", size: AVATAR_MAX_BYTES }), { ok: true });
});

test("the picker turns away other files, empty and oversized ones", () => {
  assert.equal(checkAvatarPick({ type: "audio/mpeg", size: 10 }).ok, false);
  assert.equal(checkAvatarPick({ type: "application/pdf", size: 10 }).ok, false);
  assert.equal(checkAvatarPick({ type: "", size: 10 }).ok, false);
  assert.equal(checkAvatarPick({ type: "image/png", size: 0 }).ok, false);
  const big = checkAvatarPick({ type: "image/png", size: AVATAR_MAX_BYTES + 1 });
  assert.equal(!big.ok && big.error, "That image is too large. Try one under 10MB.");
});

test("uploads only the processed WebP, JPEG or PNG, up to 1MB", () => {
  assert.deepEqual(checkAvatar({ type: "image/webp", size: 40_000 }), { ok: true, type: "image/webp", ext: "webp" });
  assert.deepEqual(checkAvatar({ type: "image/jpeg", size: 2048 }), { ok: true, type: "image/jpeg", ext: "jpg" });
  assert.deepEqual(checkAvatar({ type: "IMAGE/PNG", size: AVATAR_UPLOAD_MAX_BYTES }), { ok: true, type: "image/png", ext: "png" });
  assert.equal(checkAvatar({ type: "image/gif", size: 10 }).ok, false);
  assert.equal(checkAvatar({ type: "image/svg+xml", size: 10 }).ok, false);
  assert.equal(checkAvatar({ type: "image/webp", size: 0 }).ok, false);
  assert.equal(checkAvatar({ type: "image/webp", size: AVATAR_UPLOAD_MAX_BYTES + 1 }).ok, false);
});

test("square crop is centered and never upscales", () => {
  assert.deepEqual(squareCrop(4000, 3000), { sx: 500, sy: 0, side: 3000, out: 512 });
  assert.deepEqual(squareCrop(1080, 1920), { sx: 0, sy: 420, side: 1080, out: 512 });
  assert.deepEqual(squareCrop(200, 300), { sx: 0, sy: 50, side: 200, out: 200 });
  assert.deepEqual(squareCrop(512, 512), { sx: 0, sy: 0, side: 512, out: 512 });
});

test("paths stay inside the member's folder", () => {
  assert.equal(avatarPath(ID, "png"), `${ID}/avatar.png`);
  assert.equal(isOwnAvatarPath(ID, `${ID}/avatar.webp`), true);
  assert.equal(isOwnAvatarPath(ID, `other/avatar.png`), false);
  assert.equal(isOwnAvatarPath(ID, `${ID}/../x/avatar.png`), false);
  assert.equal(isOwnAvatarPath(ID, `${ID}/avatar.gif`), false);
  assert.equal(isOwnAvatarPath(ID, null), false);
});

test("monogram letters and a stable hue", () => {
  assert.equal(monogram("Kuzey Kovalak", ID).letters, "KK");
  assert.equal(monogram("kuzey", ID).letters, "K");
  assert.equal(monogram("Ada  Grace   Lovelace", ID).letters, "AL");
  assert.equal(monogram("", ID, "kuzey@example.com").letters, "K");
  assert.equal(monogram(null, ID).letters, "");
  assert.equal(monogram("A", ID).hue, monogram("B", ID).hue);
});
