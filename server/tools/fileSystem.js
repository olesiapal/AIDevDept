import fs from "node:fs/promises";
import path from "node:path";

function resolveSafe(rootDir, targetPath) {
  const resolved = path.resolve(rootDir, targetPath);
  if (!resolved.startsWith(path.resolve(rootDir))) {
    throw new Error("Path escapes project root.");
  }
  return resolved;
}

export async function readProjectFile(rootDir, targetPath) {
  return fs.readFile(resolveSafe(rootDir, targetPath), "utf8");
}

export async function writeProjectFile(rootDir, targetPath, content) {
  const filePath = resolveSafe(rootDir, targetPath);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content);
  return { path: targetPath, bytes: Buffer.byteLength(content) };
}

export async function listProjectFiles(rootDir, targetPath = ".") {
  const dir = resolveSafe(rootDir, targetPath);
  const entries = await fs.readdir(dir, { withFileTypes: true });
  return entries.map((entry) => ({
    name: entry.name,
    type: entry.isDirectory() ? "directory" : "file"
  }));
}
