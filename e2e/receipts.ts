import { writeFileSync } from 'node:fs';
import type {
	FullConfig,
	Reporter,
	Suite,
	TestCase,
	TestResult,
	TestStep
} from '@playwright/test/reporter';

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
	}
	private passed: [string, number][] = [];
	onEnd() {
		writeFileSync('passed.json', JSON.stringify(this.passed));
	}
}
