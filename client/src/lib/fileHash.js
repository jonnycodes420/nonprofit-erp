// client/src/lib/fileHash.js · MIGRATE-1. Each file's name, size and SHA-256, worked out in the browser: the server is
// sent the cells, never the file. Null where the browser can't (no crypto on a plain http page): the sheet then says the
// hash was not kept, never a made-up one.
export async function fileHashes(file) {
  const files = file && file.files ? file.files : file ? [file] : [];
  try {
    const out = [];
    for (const f of files) {
      const buf = await f.arrayBuffer(), d = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
      out.push({ name: f.name, bytes: buf.byteLength, sha256: [...d].map(b => b.toString(16).padStart(2, "0")).join("") });
    }
    return out;
  } catch { return null; }
}
