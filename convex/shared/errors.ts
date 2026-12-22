import { ConvexError } from 'convex/values';

import type { ErrorField, PublicError } from '../../src/lib/shared/domain/errors';

export type Refusal = Omit<PublicError, 'field'> & { readonly field?: ErrorField };

export function publicError(refusal: Refusal): ConvexError<Refusal> {
	return new ConvexError(refusal);
}
