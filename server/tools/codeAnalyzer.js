import fs from "node:fs/promises";
import path from "node:path";

const CODE_EXTENSIONS = new Set([".js", ".jsx", ".ts", ".tsx", ".json", ".md", ".css"]);

async function walk(dir, files = []) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "dist") continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(fullPath, files);
    } else if (CODE_EXTENSIONS.has(path.extname(entry.name))) {
      files.push(fullPath);
    }
  }
  return files;
}

export async function analyzeCodebase(rootDir) {
  const files = await walk(rootDir);
  let lineCount = 0;
  for (const file of files) {
    const content = await fs.readFile(file, "utf8");
    lineCount += content.split("\n").length;
  }
  return {
    files: files.length,
    lines: lineCount,
    rootDir
  };
}
