import assert from "node:assert/strict";
import { test } from "node:test";
import { MOST_LETTERS, MOST_PICTURE, feedbackText, pathOf, pictureType, readFeedback, type Feedback } from "./message";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const bytes = (text: string) => new TextEncoder().encode(text);
const jpeg = (size = 20) => {
  const b = Buffer.alloc(size, 1);
  b.set([0xff, 0xd8, 0xff], 0);
  b.set([0xff, 0xd9], size - 2);
  return b;
};
const form = (more: object = {}) => ({ body: "It is slow", page: "/events", version: "0ac7633", ...more });

test("a picture is what its bytes say, not its name: an SVG or a page is none", () => {
  assert.equal(pictureType(PNG), "png");
  assert.equal(pictureType(jpeg()), "jpeg");
  assert.equal(pictureType(bytes("RIFF1234WEBPVP8 ")), "webp");
  for (const other of ["<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'/>", "<?xml version='1.0'?><svg/>", "<!DOCTYPE html>", "GIF89a......", "%PDF-1.7", "RIFF1234WAVEfmt ", "BM", ""]) assert.equal(pictureType(bytes(other)), null, other);
});

test("only a whole JPEG of the right size is taken", () => {
  const read = (screenshot: unknown) => readFeedback(form({ screenshot }));
  assert.equal((read(jpeg().toString("base64")) as Feedback).screenshot, jpeg().toString("base64"));
  assert.ok("body" in read(jpeg(MOST_PICTURE).toString("base64")));
  assert.deepEqual(read(jpeg(MOST_PICTURE + 1).toString("base64")), { problem: "The picture is too large" });
  for (const other of [Buffer.from(PNG), Buffer.from("<svg/>"), jpeg().subarray(0, 18)]) assert.deepEqual(read(other.toString("base64")), { problem: "Not a JPEG" });
  for (const other of ["", "data:image/jpeg;base64,/9j/", "not base64!", 5, {}, [jpeg().toString("base64")]]) assert.deepEqual(read(other), { problem: "Not a picture" });
  assert.equal((read(undefined) as Feedback).screenshot, null);
});

test("the text is needed and has a limit, and what a database cannot keep is left out", () => {
  for (const body of [undefined, "", " \n ", 5, "\u0000"]) assert.deepEqual(readFeedback(form({ body })), { problem: "There is no text" });
  assert.deepEqual(readFeedback(form({ body: "x".repeat(MOST_LETTERS + 1) })), { problem: "The text is too long" });
  assert.equal((readFeedback(form({ body: " a\u0000b\r\nc\ud83d \u{1F600} " })) as Feedback).body, "ab\nc \u{1F600}");
  assert.deepEqual(readFeedback(form({ version: "a b" })), { problem: "Not a version" });
});

test("of the page's address only the path is kept", () => {
  assert.equal(pathOf("/workflows?id=my-secret-idea"), "/workflows");
  assert.equal(pathOf("/company/BRK-B#x"), "/company/BRK-B");
  for (const page of [undefined, 5, "", "events", "https://evil.example/x", "/a b", "/<b>", `/${"a".repeat(300)}`]) assert.equal(pathOf(page), "/", String(page));
});

const USER = "22222222-2222-4222-8222-222222222222";
test("the message on Discord names the account by its short id, shows the text as typed and never gets too long", () => {
  const say = (more: Partial<Feedback> = {}) => feedbackText({ body: "It is slow", page: "/events", version: "0ac76337b2c4d5e6f70819a2b3c4d5e6f7081920", screenshot: null, ...more }, USER);
  assert.equal(say(), "**Feedback from 22222222**\n> It is slow\nPage /events, version 0ac7633.");
  assert.match(say({ screenshot: "x" }), /With a screenshot, on \/data\/testers\.$/);
  const nasty = say({ body: "@everyone <@1> [click](https://evil.example)\n# big\n```x" });
  assert.doesNotMatch(nasty, /[^\\]@|[^\\]\[|https:|[^\\]`|\n# /);
  const long = say({ body: "*".repeat(MOST_LETTERS) });
  assert.ok(long.length < 1900, String(long.length));
  assert.match(long, /all of it is on \/data\/testers\)\nPage/);
});
