import type { OptimisticLocalStore } from 'convex/browser';
import type { FunctionReturnType } from 'convex/server';
import { useMutation } from 'convex-svelte';
import { SvelteMap } from 'svelte/reactivity';

import { api } from '$convex/_generated/api';
import { getShellQueries } from '$lib/features/shell';
import type { Id } from '$convex/_generated/dataModel';
import { attempt } from '$lib/shared/attempt';

const refused = "Budge couldn't save that. Try again.";

function moveInList<T>(items: readonly T[], from: number, to: number): T[] {
	const moved = [...items];
	const [item] = moved.splice(from, 1);
	if (item !== undefined) moved.splice(to, 0, item);
	return moved;
}

function placeIn<T>(
	items: readonly T[],
	idOf: (item: T) => string,
	id: string,
	target: string
): T[] {
	const from = items.findIndex((item) => idOf(item) === id);
	const to = items.findIndex((item) => idOf(item) === target);
	return from === -1 || to === -1 ? [...items] : moveInList(items, from, to);
}

type ListedGroups = FunctionReturnType<typeof api.categories.functions.list>['groups'];
export type ManagedGroup = ListedGroups[number];
type MonthGroups = FunctionReturnType<typeof api.budget.functions.month>['groups'];

function reorderOptimistically(
	store: OptimisticLocalStore,
	reorder: {
		listed: (groups: ListedGroups) => ListedGroups;
		month: (groups: MonthGroups) => MonthGroups;
	}
) {
	const listed = store.getQuery(api.categories.functions.list, {});
	if (listed !== undefined)
		store.setQuery(
			api.categories.functions.list,
			{},
			{ ...listed, groups: reorder.listed(listed.groups) }
		);
	for (const { args, value } of store.getAllQueries(api.budget.functions.month)) {
		if (value !== undefined)
			store.setQuery(api.budget.functions.month, args, {
				...value,
				groups: reorder.month(value.groups)
			});
	}
}

export class CategoryActions {
	readonly #list = getShellQueries().categories;
	readonly #rename = useMutation(api.categories.functions.rename);
	readonly #renameGroup = useMutation(api.categories.functions.renameGroup);
	readonly #move = useMutation(api.categories.functions.move);
	readonly #moveGroup = useMutation(api.categories.functions.moveGroup);
	readonly #setHidden = useMutation(api.categories.functions.setHidden);
	readonly #setGroupHidden = useMutation(api.categories.functions.setGroupHidden);
	readonly #latest = new SvelteMap<string, number>();

	readonly groups: ManagedGroup[] = $derived(this.#list.data?.groups ?? []);
	failure: { id: string; message: string } | null = $state(null);

	rename(categoryId: Id<'categories'>, name: string) {
		return this.#rename({ categoryId, name });
	}

	renameGroup(groupId: Id<'categoryGroups'>, name: string) {
		return this.#renameGroup({ groupId, name });
	}

	placeCategory(
		groupId: Id<'categoryGroups'>,
		categoryId: Id<'categories'>,
		target: Id<'categories'>
	) {
		const index =
			this.groups.find((g) => g._id === groupId)?.categories.findIndex((c) => c._id === target) ??
			-1;
		if (index === -1 || target === categoryId) return;
		void this.#save(categoryId, () =>
			this.#move(
				{ categoryId, groupId, index },
				{
					optimisticUpdate: (store) => {
						reorderOptimistically(store, {
							listed: (groups) =>
								groups.map((g) =>
									g._id === groupId
										? { ...g, categories: placeIn(g.categories, (c) => c._id, categoryId, target) }
										: g
								),
							month: (groups) =>
								groups.map((g) =>
									g.id === groupId
										? { ...g, categories: placeIn(g.categories, (c) => c.id, categoryId, target) }
										: g
								)
						});
					}
				}
			)
		);
	}

	moveToGroup(categoryId: Id<'categories'>, groupId: Id<'categoryGroups'>) {
		const index = this.groups.find((g) => g._id === groupId)?.categories.length;
		if (index === undefined) return Promise.resolve(false);
		return this.#save(categoryId, () => this.#move({ categoryId, groupId, index }));
	}

	placeGroup(groupId: Id<'categoryGroups'>, target: Id<'categoryGroups'>) {
		const index = this.groups.findIndex((g) => g._id === target);
		if (index === -1 || target === groupId) return;
		void this.#save(groupId, () =>
			this.#moveGroup(
				{ groupId, index },
				{
					optimisticUpdate: (store) => {
						reorderOptimistically(store, {
							listed: (groups) => placeIn(groups, (g) => g._id, groupId, target),
							month: (groups) => placeIn(groups, (g) => g.id, groupId, target)
						});
					}
				}
			)
		);
	}

	setHidden(categoryId: Id<'categories'>, hidden: boolean) {
		return this.#save(categoryId, () => this.#setHidden({ categoryId, hidden }));
	}

	setGroupHidden(groupId: Id<'categoryGroups'>, hidden: boolean) {
		return this.#save(groupId, () => this.#setGroupHidden({ groupId, hidden }));
	}

	async #save(id: string, save: () => Promise<unknown>) {
		const ticket = (this.#latest.get(id) ?? 0) + 1;
		this.#latest.set(id, ticket);
		if (this.failure?.id === id) this.failure = null;
		const saved = await attempt(save);
		if (saved.ok || this.#latest.get(id) !== ticket) return saved.ok;
		this.failure = { id, message: saved.error?.message ?? refused };
		return false;
	}
}
