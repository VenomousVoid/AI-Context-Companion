import { describe, expect, it } from 'vitest';
import type { CodeArtifact } from './types';
import { versionArtifacts } from './versioning';

function makeArtifact(content: string, version = 1, id = 'art-1'): CodeArtifact {
	return {
		id,
		path: 'x.ts',
		lang: 'ts',
		content,
		source: 'chat-block',
		version,
		status: 'created',
		updatedAt: 1000,
	};
}

describe('versionArtifacts', () => {
	it('counts duplicate line additions', () => {
		const prev = [makeArtifact('run();', 1, 'art-1')];
		const next = [makeArtifact('run();\nrun();', 1, 'incoming-1')];
		const [res] = versionArtifacts(prev, next);

		expect(res.id).toBe('art-1');
		expect(res.status).toBe('modified');
		expect(res.version).toBe(2);
		expect(res.changeSummary).toBe('+1/-0 lines');
		expect(res.changedLineRanges).toEqual([{ start: 1, end: 1 }]);
	});

	it('counts duplicate line removals', () => {
		const prev = [makeArtifact('run();\nrun();', 1)];
		const next = [makeArtifact('run();', 2)];
		const [res] = versionArtifacts(prev, next);

		expect(res.status).toBe('modified');
		expect(res.changeSummary).toBe('+0/-1 lines');
	});

	it('counts replacements', () => {
		const prev = [makeArtifact('const a = 1;\nconst b = 2;', 1)];
		const next = [makeArtifact('const a = 1;\nconst b = 3;', 2)];
		const [res] = versionArtifacts(prev, next);

		expect(res.status).toBe('modified');
		expect(res.changeSummary).toBe('+1/-1 lines');
		expect(res.changedLineRanges).toEqual([{ start: 1, end: 1 }]);
	});

	it('marks unchanged input without incrementing version', () => {
		const prev = [makeArtifact('run();', 1)];
		const next = [makeArtifact('run();', 1)];
		const [res] = versionArtifacts(prev, next);

		expect(res.status).toBe('unchanged');
		expect(res.version).toBe(1);
	});

	it('handles a 5,000-line synthetic file with repeated lines', () => {
		const baseLines = Array.from({ length: 5000 }, (_, i) => `line_${i % 100}();`);
		const nextLines = [...baseLines, 'line_0();', 'line_0();'];
		const prev = [makeArtifact(baseLines.join('\n'), 1)];
		const next = [makeArtifact(nextLines.join('\n'), 2)];

		const [res] = versionArtifacts(prev, next);
		expect(res.status).toBe('modified');
		expect(res.changeSummary).toBe('+2/-0 lines');
	});
});
