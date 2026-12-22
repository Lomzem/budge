import { expect, test } from 'vitest';
import { journeys } from '../../e2e/journeys';
import { findFixture } from './fixtures';

test('every journey has its own name and an existing fixture', () => {
	const names = new Set(journeys.map(({ name }) => name));
	expect(names.size).toBe(journeys.length);
	for (const { fixture } of journeys) expect(findFixture(fixture), fixture).toBeDefined();
});
