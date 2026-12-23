import { redirect } from '@sveltejs/kit';

import { returnPath } from '$lib/features/auth/domain/signIn';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, url }) => {
	const returnTo = returnPath(url);
	if (locals.auth().userId) redirect(307, returnTo);
	return { returnTo };
};
