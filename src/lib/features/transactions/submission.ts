import type { FunctionArgs } from 'convex/server';

import type { api } from '$convex/_generated/api';
import type { CallError } from '$lib/shared/attempt';
import { errorLabel } from '$lib/shared/errorLabel';

import type { RowPatch } from './domain/rowOperations';
import type { Row } from './registerRows.svelte';
import type { Draft, Field, Fields } from './transactionDraft';

export type Edit = FunctionArgs<typeof api.transactions.functions.update>;

export interface Problem {
	readonly message: string;
	readonly field?: Field | undefined;
}

export interface KeptDraft {
	readonly row: Row | undefined;
	readonly draft: Draft;
	readonly problem: Problem;
}

interface Submitted {
	readonly draft: Draft;
	readonly shown: Required<RowPatch>;
}

export interface Creation extends Submitted {
	readonly fields: Fields;
}

export interface Revision extends Submitted {
	readonly row: Row;
	readonly fields: Edit;
}

export function refusalOf(error: CallError | undefined, operation: string): Problem {
	const field = error?.field === 'date' ? { kind: 'date' as const } : undefined;
	return { message: errorLabel(error, operation), field };
}
