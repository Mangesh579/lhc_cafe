// small-hardening-2: receipt photos and event screenshots are shrunk in the browser before upload (longest side 1600 px,
// quality 0.8). Only an image larger than that is touched; a PDF, a small image, or any failure sends the original file.
export const SHRINK_MAX_SIDE = 1600;
export const SHRINK_QUALITY = 0.8;

// pure: the size and type to shrink to, or null to send the file as it is. JPEG stays JPEG; PNG and WebP become WebP
// (it keeps transparency, and the server accepts it)
export function shrinkPlan(type: string, w: number, h: number, max = SHRINK_MAX_SIDE): { w: number; h: number; type: string } | null {
  if (!/^image\/(jpeg|png|webp)$/.test(type) || !(w > 0 && h > 0) || Math.max(w, h) <= max) return null;
  const k = max / Math.max(w, h);
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)), type: type === "image/jpeg" ? "image/jpeg" : "image/webp" };
}

export async function shrinkImage(file: File): Promise<File> {
  try {
    if (!/^image\//.test(file.type) || typeof createImageBitmap !== "function") return file;
    // "from-image" turns the picture by its EXIF orientation, so a phone photo is not sideways
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const plan = shrinkPlan(file.type, bmp.width, bmp.height);
    if (!plan) { bmp.close(); return file; }
    const canvas = document.createElement("canvas");
    canvas.width = plan.w; canvas.height = plan.h;
    const g = canvas.getContext("2d");
    if (!g) { bmp.close(); return file; }
    g.drawImage(bmp, 0, 0, plan.w, plan.h);
    bmp.close();
    const blob = await new Promise<Blob | null>(ok => canvas.toBlob(ok, plan.type, SHRINK_QUALITY));
    // a browser that cannot write the type answers with PNG instead; then, or when it came out no smaller, keep the original
    if (!blob || blob.type !== plan.type || blob.size >= file.size) return file;
    const name = file.name.replace(/\.[^.]*$/, "") + (plan.type === "image/jpeg" ? ".jpg" : ".webp");
    return new File([blob], name, { type: plan.type, lastModified: file.lastModified });
  } catch { return file; }
}
