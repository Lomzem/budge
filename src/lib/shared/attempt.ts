import { type PublicError, readPublicError } from './domain/errors';

export type CallError = Omit<PublicError, 'message'>;

export type Attempt<A> =
	| { readonly ok: true; readonly value: A }
	| { readonly ok: false; readonly error: CallError | undefined };

export function readCallError(thrown: unknown): CallError | undefined {
	const refusal = readPublicError(thrown);
	if (refusal === undefined) return undefined;
	const { message: _, ...error } = refusal;
	return error;
}

export function attempt<A>(run: () => PromiseLike<A>): Promise<Attempt<A>> {
	return new Promise<A>((resolve) => {
		resolve(run());
	}).then(
		(value): Attempt<A> => ({ ok: true, value }),
		(thrown: unknown): Attempt<A> => ({ ok: false, error: readCallError(thrown) })
	);
}
