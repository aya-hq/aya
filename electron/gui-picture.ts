// A picture pasted or dropped into a conversation without a file of its own. Agents take PNG, JPEG and WebP; other
// formats a browser or the clipboard hands over (GIF, TIFF, BMP…) are converted to PNG first.

export const MAX_PICTURE_BYTES = 25 * 1024 * 1024;

export function pictureFormat(bytes: Uint8Array): "png" | "jpg" | "webp" | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "webp";
  return null;
}

/** The bytes to save and their extension; the format is read from the bytes, never from a name or a MIME type. */
export function pictureForAgent(bytes: Buffer, toPng: (bytes: Buffer) => Buffer | null): { bytes: Buffer; extension: string } {
  if (!bytes.length) throw Error("The picture is empty");
  if (bytes.length > MAX_PICTURE_BYTES) throw Error("The picture is larger than 25 MB. Save it to a file and attach that instead.");
  const format = pictureFormat(bytes);
  if (format) return { bytes, extension: format };
  const png = toPng(bytes);
  if (!png?.length) throw Error("This picture's format cannot be read. Save it as PNG or JPEG and attach that.");
  return { bytes: png, extension: "png" };
}

const DOWNLOAD_TIMEOUT_MS = 15000;

/** A picture a web page let the user drag only as its address: fetched once, over https, within the size limit. */
export async function downloadPicture(url: string, fetchImpl: typeof fetch = fetch): Promise<{ name: string; bytes: Buffer }> {
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw Error("The dragged picture has no address Aya can download"); }
  if (parsed.protocol !== "https:") throw Error("Only pictures from https addresses are downloaded. Copy the picture and paste it instead.");
  const response = await fetchImpl(parsed, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS), redirect: "follow", credentials: "omit" } as RequestInit);
  if (!response.ok) throw Error(`The picture could not be downloaded (HTTP ${response.status}). Copy it and paste it instead.`);
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > MAX_PICTURE_BYTES) throw Error("The picture is larger than 25 MB. Save it to a file and attach that instead.");
  const bytes = Buffer.from(await response.arrayBuffer());
  const name = decodeURIComponent(parsed.pathname.split("/").pop() || "") || "picture";
  return { name, bytes };
}
