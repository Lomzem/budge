import { redirect } from '@sveltejs/kit';

import { signInQuery } from '$lib/features/auth/domain/signIn';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals, url }) => {
	if (!locals.auth().userId) redirect(307, '/sign-in' + signInQuery(url));
};
