// Agent markdown files carry their iteration cap as a `steps:` line in the leading frontmatter.
// The repo files are only defaults: the dashboard value is written into the copies the agent
// container reads (chat checkout / per-job worktree), so nothing here is ever committed.

/** OpenCode agent name -> its markdown file, relative to the repository root. */
export const AGENT_FILES = {
  chat: '.opencode/agents/chat.md',
  'feature-plan': '.opencode/agents/feature-plan.md',
  'feature-build': '.opencode/agents/feature-build.md',
} as const;

export type AgentName = keyof typeof AGENT_FILES;

/**
 * Set the agent's `steps:` frontmatter line. `steps > 0` replaces an existing line or appends one;
 * `steps <= 0` removes it (unlimited). Everything outside that line is left byte-for-byte alone,
 * and text without a leading `---` block is returned unchanged.
 */
export function withSteps(md: string, steps: number): string {
  if (!Number.isFinite(steps)) return md;
  const lines = md.split('\n');
  if (lines[0]?.trim() !== '---') return md;
  const end = lines.findIndex((line, i) => i > 0 && line.trim() === '---');
  if (end < 0) return md;
  const head = lines[0] as string;
  const frontmatter = lines.slice(1, end);
  const rest = lines.slice(end);
  const index = frontmatter.findIndex((line) => /^steps\s*:/.test(line.trim()));
  const wanted = Math.trunc(steps);
  if (wanted <= 0) {
    if (index < 0) return md;
    frontmatter.splice(index, 1);
  } else if (index >= 0) {
    const line = `steps: ${wanted}`;
    if (frontmatter[index] === line) return md;
    frontmatter[index] = line;
  } else {
    frontmatter.push(`steps: ${wanted}`);
  }
  return [head, ...frontmatter, ...rest].join('\n');
}
