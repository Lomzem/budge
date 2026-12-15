import { writeFileSync } from 'node:fs';
import { test } from '@playwright/test';
import type {
	FullConfig,
	Reporter,
	Suite,
	TestCase,
	TestResult,
	TestStep
} from '@playwright/test/reporter';
import { z } from 'zod';

export const shiftTags = [
	'a',
	'button',
	'div',
	'form',
	'h1',
	'h2',
	'header',
	'input',
	'label',
	'li',
	'main',
	'nav',
	'p',
	'section',
	'span',
	'td',
	'tr',
	'other'
] as const;

const rectangle = z.array(z.number()).length(4);
const layoutShift = z.object({
	navigation: z.int().nonnegative(),
	value: z.number().nonnegative(),
	viewport: z.array(z.int().positive()).length(2),
	sources: z
		.array(z.object({ tag: z.enum(shiftTags), previous: rectangle, current: rectangle }))
		.max(3)
});

export type ShiftDiagnostic = z.infer<typeof layoutShift>;

export function recordLayoutShift({ navigation, value, viewport, sources }: ShiftDiagnostic) {
	if (!process.env.E2E_TESTS_START) return;
	const shift = layoutShift.safeParse({ navigation, value, viewport, sources });
	if (shift.success) {
		test.info().annotations.push({ type: 'layout-shift', description: JSON.stringify(shift.data) });
	}
}

export default class Receipts implements Reporter {
	onBegin(_config: FullConfig, suite: Suite) {
		writeFileSync(
			'discovered.json',
			JSON.stringify(suite.allTests().map((test) => test.parent.title))
		);
	}
	onStepEnd(_test: TestCase, _result: TestResult, step: TestStep) {
		if (step.category !== 'fixture' || step.parent?.title !== 'Before Hooks') return;
		if (step.title === 'Fixture "signedIn"') console.log('phase', 'sign-in', step.duration);
		if (step.title === 'Fixture "seeded"') console.log('phase', 'reset', step.duration);
	}
	onTestEnd(test: TestCase, result: TestResult) {
		const name = test.parent.title;
		console.log(name, result.status, result.duration);
		if (result.status === 'passed' && test.expectedStatus === 'passed') {
			this.passed.push([name, result.duration]);
			return;
		}
		const step = result.steps.findLast((item) => item.error && item.category === 'test.step');
		for (const location of [result.error?.location, step?.location]) {
			const source = location?.file.match(/\/e2e\/([\w./-]+\.ts)$/)?.[1];
			if (location && source) console.error('failure', name, source + ':' + String(location.line));
		}
		const shift = result.annotations.find((item) => item.type === 'layout-shift');
		if (result.status !== 'failed' || !shift?.description) return;
		try {
			const parsed = layoutShift.safeParse(JSON.parse(shift.description));
			if (parsed.success) {
				const { data } = parsed;
				console.error(
					'layout-shift',
					name,
					JSON.stringify({ ...data, value: Number(data.value.toFixed(6)) })
				);
			}
		} catch {
			return;
		}
	}
	private passed: [string, number][] = [];
	onEnd() {
		writeFileSync('passed.json', JSON.stringify(this.passed));
	}
}
