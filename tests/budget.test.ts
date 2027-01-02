import { describe, it, expect } from 'vitest';
import { budgetArtifacts } from '@/lib/coding/budget';
import type { CodeArtifact, ProgressState } from '@/lib/coding/types';

const progress: ProgressState = {
  goal: 'Test artifact prioritization',
  stack: ['TypeScript'],
  done: [],
  inProgress: [],
  remaining: [],
  errors: [],
  decisions: [],
  runInstructions: [],
  source: 'heuristic',
  confidence: 'low',
  capturedAt: 1000,
};

function artifact(
  overrides: Partial<CodeArtifact> & Pick<CodeArtifact, 'id' | 'path' | 'content' | 'status' | 'updatedAt'>,
): CodeArtifact {
  return {
    lang: 'ts',
    source: 'artifact',
    version: 1,
    ...overrides,
  };
}

describe('budgetArtifacts', () => {
  it('prioritizes modified, created, and unchanged files and reduces content under a tight budget', () => {
    const modifiedOlder = artifact({
      id: 'modified-older',
      path: 'src/modified-older.ts',
      content: 'export const older = true;',
      status: 'modified',
      updatedAt: 1000,
    });

    const modifiedNewer = artifact({
      id: 'modified-newer',
      path: 'src/modified-newer.ts',
      content: 'export const newer = true;',
      status: 'modified',
      updatedAt: 2000,
    });

    const createdContent = Array.from({ length: 180 }, () => 'x'.repeat(50)).join('\n');

    const created = artifact({
      id: 'created',
      path: 'src/created.ts',
      content: createdContent,
      status: 'created',
      updatedAt: 3000,
    });

    const unchanged = artifact({
      id: 'unchanged',
      path: 'src/unchanged.ts',
      content: 'x'.repeat(8000),
      status: 'unchanged',
      updatedAt: 4000,
    });

    // Deliberately provide artifacts in an order different from their priority.
    const result = budgetArtifacts([unchanged, created, modifiedOlder, modifiedNewer], progress, 'chatgpt', 'lean', {
      codingBudgets: { chatgpt: 1000 },
    });

    expect(result.budgetTokens).toBe(1000);

    expect(result.entries.map((entry) => entry.artifact.path)).toEqual([
      'src/modified-newer.ts',
      'src/modified-older.ts',
      'src/created.ts',
      'src/unchanged.ts',
    ]);

    expect(result.entries.map((entry) => entry.mode)).toEqual(['full', 'full', 'changed_regions', 'omitted']);

    const [newerEntry, olderEntry, createdEntry, unchangedEntry] = result.entries;

    expect(newerEntry.artifact).toBe(modifiedNewer);
    expect(olderEntry.artifact).toBe(modifiedOlder);
    expect(createdEntry.artifact).toBe(created);
    expect(unchangedEntry.artifact).toBe(unchanged);

    expect(newerEntry.renderedContent).toBe(modifiedNewer.content);
    expect(olderEntry.renderedContent).toBe(modifiedOlder.content);

    expect(createdEntry.renderedContent).not.toBe(createdContent);
    expect(createdEntry.renderedContent.length).toBeLessThan(createdContent.length);
    expect(createdEntry.renderedContent).toContain('x'.repeat(50));
    expect(createdEntry.tokens).toBeGreaterThan(0);

    expect(unchangedEntry.renderedContent).toBe('');
    expect(unchangedEntry.tokens).toBe(0);
  });
});
