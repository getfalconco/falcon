"use client";

import { AVATAR_SIZE, squareCrop } from "./avatar";

/**
 * Turns a picked image into the stored profile photo, in the browser: the
 * centered square, at most AVATAR_SIZE px, as WebP (JPEG on a white ground
 * where the browser cannot encode WebP). Re-encoding also drops the
 * original's metadata (location, camera). Throws when the image can't be read.
 */
export async function squareAvatar(file: Blob, size = AVATAR_SIZE): Promise<Blob> {
  const source = await decode(file);
  try {
    const { sx, sy, side, out } = squareCrop(source.width, source.height, size);
    const canvas = document.createElement("canvas");
    canvas.width = out;
    canvas.height = out;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    const draw = (ground?: string) => {
      ctx.clearRect(0, 0, out, out);
      if (ground) {
        ctx.fillStyle = ground;
        ctx.fillRect(0, 0, out, out);
      }
      ctx.drawImage(source.image, sx, sy, side, side, 0, 0, out, out);
    };
    draw();
    const webp = await toBlob(canvas, "image/webp", 0.86);
    if (webp && webp.type === "image/webp") return webp;
    draw("#ffffff");
    const jpeg = await toBlob(canvas, "image/jpeg", 0.88);
    if (jpeg && jpeg.type === "image/jpeg") return jpeg;
    throw new Error("encode failed");
  } finally {
    source.close();
  }
}

type Decoded = { image: CanvasImageSource; width: number; height: number; close: () => void };

async function decode(file: Blob): Promise<Decoded> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { image: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
    } catch {
      // Some formats (SVG in some browsers) only open through an <img>.
    }
  }
  const url = URL.createObjectURL(file);
  const close = () => URL.revokeObjectURL(url);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    if (!img.naturalWidth || !img.naturalHeight) throw new Error("empty image");
    return { image: img, width: img.naturalWidth, height: img.naturalHeight, close };
  } catch (err) {
    close();
    throw err;
  }
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}
