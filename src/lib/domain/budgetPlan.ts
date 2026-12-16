import type { Budget, CategoryBudget } from './budget';

export type AutoAssignMode =
	| 'underfunded'
	| 'coverOverspent'
	| 'assignedLastMonth'
	| 'spentLastMonth'
	| 'averageAssigned'
	| 'averageSpent'
	| 'reduceOverfunding'
	| 'resetAssigned'
	| 'resetAvailable';

export interface PlannedCategoryChange<C extends string = string> {
	categoryId: C;
	name: string;
	before: number;
	after: number;
	delta: number;
}

export interface AutoAssignPlan<C extends string = string> {
	mode: AutoAssignMode;
	changes: PlannedCategoryChange<C>[];
	totalDelta: number;
	nextReadyToAssign: number;
	affectedCount: number;
	createsOverspendingCount: number;
}

export interface RecoveryDonor<C extends string = string> {
	categoryId: C;
	name: string;
	assigned: number;
	available: number;
	overfunded: number;
}

export interface RecoveryPlan<C extends string = string> {
	deficit: number;
	donors: RecoveryDonor<C>[];
	autoChanges: PlannedCategoryChange<C>[];
	coveredAmount: number;
	remainingDeficit: number;
}

type TargetAssigner = <C extends string, A extends string>(
	category: CategoryBudget<C, A>
) => number;

const TARGET_ASSIGNER: Record<AutoAssignMode, TargetAssigner> = {
	underfunded: (category) =>
		category.assigned +
		Math.max(
			category.target?.needed ?? 0,
			category.payment?.uncovered ?? 0,
			category.available < 0 ? -category.available : 0
		),
	coverOverspent: (category) =>
		category.available < 0 ? category.assigned - category.available : category.assigned,
	assignedLastMonth: (category) => category.history.lastMonthAssigned,
	spentLastMonth: (category) =>
		category.payment === null ? category.history.lastMonthSpent : category.assigned,
	averageAssigned: (category) => category.history.avgAssigned,
	averageSpent: (category) =>
		category.payment === null ? category.history.avgSpent : category.assigned,
	reduceOverfunding: (category) =>
		category.assigned - Math.min(category.history.overfunded, Math.max(0, category.available)),
	resetAssigned: () => 0,
	resetAvailable: (category) => category.assigned - category.available
};

function targetAssignedFor<C extends string, A extends string>(
	category: CategoryBudget<C, A>,
	mode: AutoAssignMode
): number {
	return TARGET_ASSIGNER[mode](category);
}

export function planAutoAssign<C extends string, G extends string, A extends string>(
	budget: Budget<C, G, A>,
	mode: AutoAssignMode,
	scopeCategoryIds?: readonly C[]
): AutoAssignPlan<C> {
	const scope =
		scopeCategoryIds !== undefined && scopeCategoryIds.length > 0
			? new Set<C>(scopeCategoryIds)
			: undefined;
	const changes: PlannedCategoryChange<C>[] = [];
	let totalDelta = 0;
	let createsOverspendingCount = 0;

	for (const group of budget.groups) {
		for (const category of group.categories) {
			if (scope !== undefined && !scope.has(category.id)) continue;
			const after = targetAssignedFor(category, mode);
			if (after === category.assigned) continue;
			const delta = after - category.assigned;
			totalDelta += delta;
			if (delta < 0 && category.available + delta < 0) createsOverspendingCount += 1;
			changes.push({
				categoryId: category.id,
				name: category.name,
				before: category.assigned,
				after,
				delta
			});
		}
	}

	return {
		mode,
		changes,
		totalDelta,
		nextReadyToAssign: budget.readyToAssign.amount - totalDelta,
		affectedCount: changes.length,
		createsOverspendingCount
	};
}

export function planRecoverReadyToAssign<C extends string, G extends string, A extends string>(
	budget: Budget<C, G, A>,
	maxNeededCents?: number
): RecoveryPlan<C> {
	const deficit = Math.max(0, maxNeededCents ?? -budget.readyToAssign.amount);
	const donors: RecoveryDonor<C>[] = [];
	for (const group of budget.groups) {
		if (group.kind === 'creditCardPayments') continue;
		for (const category of group.categories) {
			if (category.payment !== null || category.available <= 0) continue;
			donors.push({
				categoryId: category.id,
				name: category.name,
				assigned: category.assigned,
				available: category.available,
				overfunded: category.history.overfunded
			});
		}
	}
	donors.sort((a, b) => b.available - a.available);

	let remaining = deficit;
	const autoChanges: PlannedCategoryChange<C>[] = [];
	for (const donor of donors) {
		if (remaining <= 0) break;
		const take = Math.min(donor.available, remaining);
		if (take <= 0) continue;
		autoChanges.push({
			categoryId: donor.categoryId,
			name: donor.name,
			before: donor.assigned,
			after: donor.assigned - take,
			delta: -take
		});
		remaining -= take;
	}

	return {
		deficit,
		donors,
		autoChanges,
		coveredAmount: deficit - remaining,
		remainingDeficit: remaining
	};
}
