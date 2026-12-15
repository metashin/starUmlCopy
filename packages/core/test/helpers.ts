import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CommandManager, Repository } from "../src/index.ts";

export const fixture = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), "utf8");

/** The user's private sample (gitignored). Tests using it are skipped when it is absent. */
export const PRIVATE_SAMPLE = fileURLToPath(new URL("../../../CCTV_DRM/CCTV_DRM.mdj", import.meta.url));
export const hasPrivateSample = existsSync(PRIVATE_SAMPLE);

export function newProject() {
  const repo = Repository.createProject("Test");
  const commands = new CommandManager(repo);
  const model = repo.children(repo.rootId, "packagedElement")[0]!;
  return { repo, commands, model };
}
