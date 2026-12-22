import { ConvexError } from 'convex/values';
import { Cause, Effect, Exit, Option } from 'effect';

import type { PublicError, PublicErrorCode } from '../../src/lib/shared/domain/errors';

export function publicError(code: PublicErrorCode, message?: string): ConvexError<PublicError> {
	return new ConvexError(message === undefined ? { code } : { code, message });
}

export async function runEffect<A, E>(
	program: Effect.Effect<A, E>,
	toPublicError: (error: E) => PublicError
): Promise<A> {
	const exit = await Effect.runPromiseExit(program);
	if (Exit.isSuccess(exit)) return exit.value;
	const failure = Cause.findErrorOption(exit.cause);
	if (Option.isNone(failure)) {
		return Effect.runPromise(Effect.failCause(exit.cause));
	}
	const { code, message } = toPublicError(failure.value);
	throw publicError(code, message);
}
