interface Visit {
	readonly month: string | null;
}

export class HeldPerMonth<Value> {
	readonly #editableMonth: () => string | null;
	readonly #resting: Value;
	readonly #month = $derived.by(() => this.#editableMonth());
	readonly #visit: Visit = $derived.by(() => ({ month: this.#month }));
	#held = $state.raw<{ readonly value: Value; readonly visit: Visit } | null>(null);

	constructor(editableMonth: () => string | null, resting: Value) {
		this.#editableMonth = editableMonth;
		this.#resting = resting;
	}

	get current(): Value {
		const visit = this.#visit;
		const held = this.#held;
		return held === null || visit.month === null || held.visit !== visit
			? this.#resting
			: held.value;
	}

	set current(value: Value) {
		this.#held = { value, visit: this.#visit };
	}
}
