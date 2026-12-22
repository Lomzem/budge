import { ConvexError } from 'convex/values';
import { Cause, Effect, Exit, Option } from 'effect';

import type { ErrorField, PublicError } from '../../src/lib/shared/domain/errors';

export type Refusal = Omit<PublicError, 'field'> & { readonly field?: ErrorField };

export function publicError(refusal: Refusal): ConvexError<Refusal> {
	return new ConvexError(refusal);
}

export async function runEffect<A, E>(
	program: Effect.Effect<A, E>,
	toRefusal: (error: E) => Refusal
): Promise<A> {
	const exit = await Effect.runPromiseExit(program);
	if (Exit.isSuccess(exit)) return exit.value;
	const failure = Cause.findErrorOption(exit.cause);
	if (Option.isNone(failure)) {
		return Effect.runPromise(Effect.failCause(exit.cause));
	}
	throw publicError(toRefusal(failure.value));
}
