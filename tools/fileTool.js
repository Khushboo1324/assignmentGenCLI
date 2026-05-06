import { mkdir, readFile as fsReadFile, writeFile } from 'fs/promises';
import path from 'path';

/**
 * Create (or overwrite) a file. Ensures the parent directory exists.
 * @param {string} filePath
 * @param {string|Buffer|Uint8Array} content
 */
export async function createFile(filePath, content) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, content);
}

/**
 * Read a file as UTF-8 text.
 * @param {string} filePath
 * @returns {Promise<string>}
 */
export async function readFile(filePath) {
  return fsReadFile(filePath, 'utf8');
}

/**
 * Create a directory (recursively).
 * @param {string} dirPath
 */
export async function makeDir(dirPath) {
  await mkdir(dirPath, { recursive: true });
}

/**
 * Write many files. Ensures each file's parent directory exists.
 * @param {{ path: string, content: string|Buffer|Uint8Array }[]} files
 * @returns {Promise<{ ok: true, written: number, paths: string[] }>}
 */
export async function writeManyFiles(files) {
  if (!Array.isArray(files)) throw new Error('writeManyFiles: "files" must be an array');

  const normalized = files.map((f, i) => {
    if (!f || typeof f !== 'object') throw new Error(`writeManyFiles: files[${i}] must be an object`);
    if (typeof f.path !== 'string') throw new Error(`writeManyFiles: files[${i}].path must be a string`);
    return { path: f.path, content: f.content ?? '' };
  });

  await Promise.all(
    normalized.map(async (f) => {
      await mkdir(path.dirname(f.path), { recursive: true });
      await writeFile(f.path, f.content);
    })
  );

  return { ok: true, written: normalized.length, paths: normalized.map((f) => f.path) };
}
