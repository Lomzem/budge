import { writeFileSync } from 'node:fs';
import type { FullConfig, Reporter, Suite, TestCase, TestResult } from '@playwright/test/reporter';

export default class Receipts implements Reporter {
	onBegin(_config: FullConfig, suite: Suite) {
		writeFileSync(
			'discovered.json',
			JSON.stringify(suite.allTests().map((test) => test.parent.title))
		);
	}
	onTestEnd(test: TestCase, result: TestResult) {
		const name = test.parent.title;
		console.log(name, result.status, result.duration);
		if (result.status === 'passed' && test.expectedStatus === 'passed') {
			this.passed.push([name, result.duration]);
		}
	}
	private passed: [string, number][] = [];
	onEnd() {
		writeFileSync('passed.json', JSON.stringify(this.passed));
	}
}
