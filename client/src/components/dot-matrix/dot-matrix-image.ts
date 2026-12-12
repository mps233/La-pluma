import { clamp01, type SampleContext } from "./dot-matrix-field";

export type ImageSamples = Readonly<{
  width: number;
  height: number;
  sums: Float64Array;
}>;

function sumsOf(pixels: Uint8ClampedArray, width: number, height: number): Float64Array {
  const sums = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let row = 0;
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      const luma =
        (0.2126 * (pixels[at] ?? 0) +
          0.7152 * (pixels[at + 1] ?? 0) +
          0.0722 * (pixels[at + 2] ?? 0)) /
        255;
      row += luma * ((pixels[at + 3] ?? 0) / 255);
      sums[(y + 1) * (width + 1) + x + 1] = (sums[y * (width + 1) + x + 1] ?? 0) + row;
    }
  }
  return sums;
}

const READ_SIZE = 256;

export async function loadImageSamples(src: string): Promise<ImageSamples> {
  if (typeof createImageBitmap !== "function" || typeof OffscreenCanvas !== "function") {
    return { width: 1, height: 1, sums: new Float64Array(4) };
  }
  const response = await fetch(src);
  if (!response.ok) {
    throw new Error(
      `Dot Matrix: the image "${src.slice(0, 80)}" did not load (${response.status}).`,
    );
  }
  const bitmap = await createImageBitmap(await response.blob());
  const scale = Math.min(1, READ_SIZE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const context = new OffscreenCanvas(width, height).getContext("2d");
  if (context === null) {
    throw new Error("Dot Matrix: no 2D canvas context to read an image.");
  }
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return {
    width,
    height,
    sums: sumsOf(context.getImageData(0, 0, width, height).data, width, height),
  };
}

function sumAt(image: ImageSamples, x: number, y: number): number {
  const cx = Math.max(0, Math.min(image.width, Math.round(x)));
  const cy = Math.max(0, Math.min(image.height, Math.round(y)));
  return image.sums[cy * (image.width + 1) + cx] ?? 0;
}

export function sampleImage(image: ImageSamples, context: SampleContext): number {
  const boxWidth = 2 * context.width + context.unit;
  const boxHeight = 2 * context.height + context.unit;
  const perPixel = Math.max(boxWidth / image.width, boxHeight / image.height);
  const px = context.u / perPixel + image.width / 2;
  const py = context.v / perPixel + image.height / 2;
  const half = context.unit / perPixel / 2;
  const [x0, x1, y0, y1] = [px - half, px + half, py - half, py + half];
  const area = Math.max(1, (Math.round(x1) - Math.round(x0)) * (Math.round(y1) - Math.round(y0)));
  const sum =
    sumAt(image, x1, y1) - sumAt(image, x0, y1) - sumAt(image, x1, y0) + sumAt(image, x0, y0);
  return clamp01(sum / area);
}
