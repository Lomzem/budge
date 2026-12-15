import type { TestCase } from '@playwright/test/reporter';
import { expect, test, vi } from 'vitest';
import Receipts from '../../e2e/receipts';

test('the shard reports only bounded layout geometry on failure', () => {
	using log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
	using error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
	const reporter = new Receipts();
	const journey = { parent: { title: 'example/start' }, expectedStatus: 'passed' } as TestCase;
	const source = { tag: 'section', previous: [0, 0, 200, 100], current: [0, 120, 200, 100] };
	const shift = { navigation: 2, value: 0.0013, viewport: [800, 600], sources: [source] };
	const report = (status: 'failed' | 'passed', description: string) => {
		reporter.onTestEnd(journey, {
			status,
			duration: 1,
			steps: [],
			attachments: [],
			errors: [],
			parallelIndex: 0,
			retry: 0,
			startTime: new Date(0),
			stderr: [],
			stdout: [],
			workerIndex: 0,
			...(status === 'failed' && { error: { message: 'private-sentinel' } }),
			annotations: [{ type: 'layout-shift', description }]
		});
	};
	report('passed', JSON.stringify(shift));
	report('failed', 'private-sentinel');
	report('failed', JSON.stringify({ ...shift, value: 'private-sentinel' }));
	report('failed', JSON.stringify({ ...shift, value: -1 }));
	for (const sources of [
		[{ ...source, tag: 'private-sentinel' }],
		[{ ...source, current: [0, 'private-sentinel', 200, 100] }],
		[source, source, source, source]
	])
		report('failed', JSON.stringify({ ...shift, sources }));
	expect(error).not.toHaveBeenCalled();
	report(
		'failed',
		JSON.stringify({
			...shift,
			value: 0.001299989,
			url: 'private-sentinel',
			sources: [{ ...source, id: 'private-sentinel' }]
		})
	);
	report('failed', JSON.stringify({ ...shift, sources: [] }));
	expect(error.mock.calls).toEqual([
		['layout-shift', 'example/start', JSON.stringify(shift)],
		['layout-shift', 'example/start', JSON.stringify({ ...shift, sources: [] })]
	]);
	expect(JSON.stringify(log.mock.calls)).not.toContain('private-sentinel');
});
