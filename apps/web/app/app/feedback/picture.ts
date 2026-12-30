/** Makes a small JPEG of a picture that the user picked, in their own browser. */
import { MOST_PICTURE, pictureType } from "./message";

/** Enough to read a page's text in it. */
const LONGEST_SIDE = 2000;
const TOO_LARGE = 25_000_000;

/** In base64. Throws when it is not a picture that a browser can draw. */
export async function pictureOf(file: Blob): Promise<string> {
  if (file.size > TOO_LARGE || !pictureType(new Uint8Array(await file.slice(0, 16).arrayBuffer()))) throw new Error("Not a picture");
  const drawn = await createImageBitmap(file);
  try {
    for (let share = Math.min(1, LONGEST_SIDE / Math.max(drawn.width, drawn.height)); share > 0.05; share *= 0.7) {
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(drawn.width * share));
      canvas.height = Math.max(1, Math.round(drawn.height * share));
      const paper = canvas.getContext("2d")!;
      // A JPEG has no transparency.
      paper.fillStyle = "#ffffff";
      paper.fillRect(0, 0, canvas.width, canvas.height);
      paper.drawImage(drawn, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL("image/jpeg", 0.85).split(",")[1];
      if (data.length * 0.75 <= MOST_PICTURE) return data;
    }
  } finally {
    drawn.close();
  }
  throw new Error("Too large");
}
