// Pulls prompts out of PROMPTS.md by heading, so the file stays the one
// place a prompt's text lives.

export function extractPrompt(promptsMd: string, heading: "Interview" | "Build" | "Critic" | "Goal"): string {
  const md = promptsMd.replaceAll("\r\n", "\n");
  const m = new RegExp(`^## ${heading}\\b[^\\n]*\\n[\\s\\S]*?^\`\`\`[^\\n]*\\n([\\s\\S]*?)^\`\`\``, "m").exec(md);
  if (!m?.[1]) throw new Error(`PROMPTS.md has no "${heading}" section with a code block`);
  return m[1];
}

/** The /goal version of a Build step, for one feature. */
export function fillGoal(template: string, id: string, step: string): string {
  return template.replaceAll("<id>", id).replaceAll("<step>", step);
}

/** Keep only the stage's "<before building>"/"<after building>" line and fill in the id and commit. */
export function fillCritic(template: string, id: string, since: string, stage: "before" | "after"): string {
  const keep = stage === "before" ? "<before building>" : "<after building>";
  const lines: string[] = [];
  for (const line of template.split("\n")) {
    if (line.startsWith("<before building>") || line.startsWith("<after building>")) {
      if (line.startsWith(keep)) lines.push(line.slice(keep.length).trimStart());
      continue;
    }
    lines.push(line);
  }
  return lines.join("\n").replaceAll("<id>", id).replaceAll("<commit>", since);
}
