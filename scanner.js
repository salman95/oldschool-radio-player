const fs = require('fs');
const path = require('path');

const fsp = fs.promises;

/* ---------- Supported audio extensions ---------- */
const AUDIO_EXTENSIONS = new Set([
  '.mp3', '.wav', '.ogg', '.flac', '.m4a',
  '.aac', '.wma', '.opus', '.webm',
]);

// How many file stats to run in parallel per directory batch.
// Bounded so a huge directory doesn't spawn thousands of concurrent stats,
// but large enough that scanning stays quick.
const STAT_BATCH = 32;

/* ---------- Recursive directory scanner (async) ---------- */
// Fully asynchronous: the event loop keeps turning while the walk runs, so
// live audio forwarding and API requests are not blocked during a scan.
async function scanDirectory(dirPath) {
  const resolved = path.resolve(dirPath);

  // Security: ensure the directory exists and is actually a directory
  let stat;
  try {
    stat = await fsp.stat(resolved);
  } catch {
    return { files: [], error: `Directory not found: ${dirPath}` };
  }
  if (!stat.isDirectory()) {
    return { files: [], error: `Not a directory: ${dirPath}` };
  }

  const files = [];
  const errors = [];

  async function walk(currentPath) {
    let entries;
    try {
      entries = await fsp.readdir(currentPath, { withFileTypes: true });
    } catch (err) {
      errors.push(`Cannot read directory: ${currentPath} (${err.message})`);
      return;
    }

    const subdirs = [];
    const audioFiles = []; // { fullPath, name }

    for (const entry of entries) {
      // Skip hidden files/dirs (dotfiles)
      if (entry.name.startsWith('.')) continue;

      const fullPath = path.join(currentPath, entry.name);

      // Symlinks are neither isDirectory() nor isFile() with withFileTypes,
      // so they are skipped here (same behavior as the old sync version).
      if (entry.isDirectory()) {
        subdirs.push(fullPath);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (AUDIO_EXTENSIONS.has(ext)) {
          audioFiles.push({ fullPath, name: entry.name });
        }
      }
    }

    // Stat files in bounded async batches — never blocks the event loop
    for (let i = 0; i < audioFiles.length; i += STAT_BATCH) {
      const batch = audioFiles.slice(i, i + STAT_BATCH);
      const sizes = await Promise.all(
        batch.map(async ({ fullPath }) => {
          try {
            return (await fsp.stat(fullPath)).size;
          } catch {
            return 0; // ignore stat errors, same as before
          }
        })
      );
      batch.forEach(({ fullPath, name }, j) => {
        files.push({
          filename: name,
          filepath: fullPath,
          display_name: stripExtension(name),
          file_size: sizes[j],
        });
      });
    }

    // Recurse into subdirectories (sequentially — each await keeps the loop free)
    for (const dir of subdirs) {
      try {
        await walk(dir);
      } catch (err) {
        errors.push(`Error processing: ${dir} (${err.message})`);
      }
    }
  }

  await walk(resolved);

  // Sort alphabetically by display name
  files.sort((a, b) => a.display_name.localeCompare(b.display_name));

  return { files, errors, directory: resolved, count: files.length };
}

function stripExtension(name) {
  const lastDot = name.lastIndexOf('.');
  if (lastDot > 0) return name.substring(0, lastDot);
  return name;
}

module.exports = { scanDirectory, AUDIO_EXTENSIONS };