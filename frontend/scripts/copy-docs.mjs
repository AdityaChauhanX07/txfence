// The documentation lives in /docs. This copies it into the website before each build.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const PAGES = {
  "README.md": "index",
  "guide.md": "guide",
  "cli.md": "cli",
  "mcp.md": "mcp",
  "security-model.md": "security-model",
  "runbook.md": "runbook",
  "failure-taxonomy.md": "failure-taxonomy",
  "design.md": "design",
};

const source = new URL("../../docs/", import.meta.url);
const target = new URL("../content/docs/", import.meta.url);

rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });

const titles = {};
for (const [file, page] of Object.entries(PAGES)) {
  const text = readFileSync(new URL(file, source), "utf8");
  titles[page] = page === "index" ? "Overview" : /^# (.*)$/m.exec(text)[1];
  const linked = text.replace(/\]\(([\w-]+\.md)(#[\w-]+)?\)/g, (link, name, anchor = "") => {
    if (PAGES[name] === undefined) throw new Error(`${file} links to ${name}, which is not on the website`);
    return `](/docs${name === "README.md" ? "" : `/${PAGES[name]}`}${anchor})`;
  });
  writeFileSync(new URL(`${page}.md`, target), linked);
}
writeFileSync(new URL("_meta.js", target), `export default ${JSON.stringify(titles, null, 2)};\n`);
