import crypto from "crypto";
import fs from "fs";

const BLOCK_SIZE = 4 * 1024 * 1024; // 4 MiB, matches @electron/asar

/**
 * Compute per-file integrity object matching @electron/asar format.
 */
export function computeFileIntegrity(buffer) {
  const hash = crypto.createHash("sha256").update(buffer).digest("hex");
  const blocks = [];
  if (buffer.length === 0) {
    blocks.push(crypto.createHash("sha256").update(Buffer.alloc(0)).digest("hex"));
  } else {
    for (let offset = 0; offset < buffer.length; offset += BLOCK_SIZE) {
      const slice = buffer.subarray(offset, Math.min(offset + BLOCK_SIZE, buffer.length));
      blocks.push(crypto.createHash("sha256").update(slice).digest("hex"));
    }
  }
  return {
    algorithm: "SHA256",
    hash,
    blockSize: BLOCK_SIZE,
    blocks,
  };
}

/**
 * Parse an existing .asar archive into { header, baseOffset, rawBuffer, headerHash }.
 */
export function readAsar(asarPath) {
  const rawBuffer = fs.readFileSync(asarPath);
  const headerSize = rawBuffer.readUInt32LE(4);
  const headerStrLen = rawBuffer.readUInt32LE(12);
  const headerStrBuf = rawBuffer.subarray(16, 16 + headerStrLen);
  const header = JSON.parse(headerStrBuf.toString("utf8"));
  const headerHash = crypto.createHash("sha256").update(headerStrBuf).digest("hex");
  const baseOffset = 8 + headerSize;
  return { header, baseOffset, rawBuffer, headerHash };
}

/**
 * Read a single file's Buffer from a parsed ASAR object.
 */
export function getAsarFile(parsed, relPath) {
  const parts = relPath.split("/").filter(Boolean);
  let node = parsed.header;
  for (const part of parts) {
    if (!node || !node.files || !(part in node.files)) {
      return null;
    }
    node = node.files[part];
  }
  if (!node || node.unpacked || node.link || node.offset === undefined) {
    return null;
  }
  const start = parsed.baseOffset + Number(node.offset);
  return parsed.rawBuffer.subarray(start, start + Number(node.size));
}

/**
 * Rebuild an ASAR archive from a parsed ASAR plus a Map<relPath, Buffer> of added/replaced files.
 * Preserves unpacked files, symlinks, executable flags, and per-file SHA256 integrity.
 */
export function repackAsar(parsed, replacementsMap) {
  const newHeader = structuredClone(parsed.header);

  // Ensure all replacement paths exist in header tree
  for (const [relPath] of replacementsMap.entries()) {
    const parts = relPath.split("/").filter(Boolean);
    let node = newHeader;
    for (let i = 0; i < parts.length - 1; i++) {
      const dir = parts[i];
      if (!node.files) node.files = {};
      if (!node.files[dir]) node.files[dir] = { files: {} };
      node = node.files[dir];
    }
    const fileName = parts[parts.length - 1];
    if (!node.files) node.files = {};
    if (!node.files[fileName]) {
      node.files[fileName] = { size: 0, offset: "0" };
    }
  }

  const dataChunks = [];
  let currentOffset = 0;

  function walk(node, prefix) {
    if (!node || !node.files) return;
    for (const name of Object.keys(node.files)) {
      const child = node.files[name];
      const relPath = prefix ? `${prefix}/${name}` : name;

      if (child.files) {
        walk(child, relPath);
      } else if (child.unpacked || child.link) {
        // Keep unpacked / symlink entries as-is
      } else {
        let buf;
        if (replacementsMap.has(relPath)) {
          buf = replacementsMap.get(relPath);
          child.size = buf.length;
          child.integrity = computeFileIntegrity(buf);
        } else {
          const origBuf = getAsarFile(parsed, relPath);
          if (!origBuf) {
            throw new Error(`Missing original ASAR file data for: ${relPath}`);
          }
          buf = origBuf;
        }
        child.offset = String(currentOffset);
        dataChunks.push(buf);
        currentOffset += buf.length;
      }
    }
  }

  walk(newHeader, "");

  const headerStrBuf = Buffer.from(JSON.stringify(newHeader), "utf8");
  const headerHash = crypto.createHash("sha256").update(headerStrBuf).digest("hex");

  const paddedHeaderStrLen = Math.ceil(headerStrBuf.length / 4) * 4;
  const headerBufSize = 4 + paddedHeaderStrLen;
  const headerSize = 4 + headerBufSize;
  const padLen = paddedHeaderStrLen - headerStrBuf.length;

  const preamble = Buffer.alloc(16);
  preamble.writeUInt32LE(4, 0);
  preamble.writeUInt32LE(headerSize, 4);
  preamble.writeUInt32LE(headerBufSize, 8);
  preamble.writeUInt32LE(headerStrBuf.length, 12);

  const outputBuffer = Buffer.concat([
    preamble,
    headerStrBuf,
    Buffer.alloc(padLen),
    ...dataChunks,
  ]);

  return { outputBuffer, headerHash };
}
