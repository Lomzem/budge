import { journeys } from './journeys';
import { test } from './test';

for (const journey of journeys) {
	test.describe(journey.name, () => {
		test.use({ fixture: journey.fixture });

		test(journey.title, async ({ page }, testInfo) => {
			await journey.run(page, {
				step: (name, body) => test.step(name, body),
				keepAsEvidence: async (download) => {
					const path = testInfo.outputPath('downloads', download.suggestedFilename());
					await download.saveAs(path);
					return path;
				}
			});
		});
	});
}
