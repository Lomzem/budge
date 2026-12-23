import {
	arrange,
	emptyHeldOrder,
	hold,
	release,
	resnapshot,
	type HeldOrder,
	type Section
} from './domain/heldOrder';
import type { RegisterFilters } from './registerFilters.svelte';
import type { Row } from './registerRows.svelte';

const NOTHING_HELD = emptyHeldOrder<Row>();

export class HeldOrderPerView {
	readonly #filters: RegisterFilters;
	readonly #view = $derived.by(() => ({
		key: this.#filters.key,
		byPayee: this.#filters.byPayee
	}));
	#kept = $state.raw<{ readonly view: object; readonly held: HeldOrder<Row> } | undefined>();
	readonly #held = $derived.by(() =>
		this.#kept?.view === this.#view ? this.#kept.held : NOTHING_HELD
	);

	constructor(filters: RegisterFilters) {
		this.#filters = filters;
	}

	#keep(held: HeldOrder<Row>) {
		if (held !== this.#held) this.#kept = { view: this.#view, held };
	}

	hold(row: Row, listed: readonly Row[], section: string): boolean {
		if (this.#filters.byPayee || !listed.some(({ _id }) => _id === row._id)) return false;
		const already = this.has(row._id);
		this.#keep(hold(this.#held, listed, row, section));
		return !already;
	}

	update(id: Row['_id'], change: (snapshot: Row) => Row | undefined) {
		this.#keep(resnapshot(this.#held, id, change));
	}

	release(id: Row['_id']) {
		this.#keep(release(this.#held, id));
	}

	clear() {
		this.#kept = undefined;
	}

	has(id: Row['_id']) {
		return this.#held.rows.has(id);
	}

	snapshotOf(id: Row['_id']): Row | undefined {
		return this.#held.rows.get(id)?.snapshot;
	}

	arrange(sections: readonly Section<Row>[], showsSnapshots: boolean) {
		return arrange(this.#held, sections, showsSnapshots);
	}
}
