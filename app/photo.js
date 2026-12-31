// An encoded picture as one that can be drawn, no larger than it is needed.

/// So much larger than its place a picture may be before it is made smaller.
const WORTH = 1.4

/// One that is to fill that size, or `null` if the browser can't open it.
export async function photoOf(blob, width, height) {
  let bitmap = null
  try {
    bitmap = await createImageBitmap(blob, { premultiplyAlpha: "premultiply" })
    const times = Math.max(width / bitmap.width, height / bitmap.height)
    if (times * WORTH >= 1 || !globalThis.OffscreenCanvas) return bitmap
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * times)), Math.max(1, Math.round(bitmap.height * times)))
    const to = canvas.getContext("2d")
    to.imageSmoothingQuality = "high"
    to.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    bitmap = null
    return canvas.transferToImageBitmap()
  } catch {
    bitmap?.close()
    return null
  }
}
