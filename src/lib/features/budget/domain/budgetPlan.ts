import type { Budget, CategoryBudget } from './budget';

export const MAX_PLAN_CHANGES = 200;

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
	exceedsLimit: boolean;
}

export type RecoveryDonorTier = 'surplus' | 'untargeted' | 'funded' | 'upcoming';

export interface RecoveryDonor<C extends string = string> {
	categoryId: C;
	name: string;
	assigned: number;
	available: number;
	take: number;
	overfunded: number;
	tier: RecoveryDonorTier;
}

export interface RecoveryPlan<C extends string = string> {
	deficit: number;
	donors: RecoveryDonor<C>[];
	autoChanges: PlannedCategoryChange<C>[];
	coveredAmount: number;
	remainingDeficit: number;
	exceedsLimit: boolean;
}

type TargetAssigner = <C extends string, A extends string>(
	category: CategoryBudget<C, A>
) => number;

const CARD_EXCLUDED_MODES = new Set<AutoAssignMode>([
	'assignedLastMonth',
	'spentLastMonth',
	'averageAssigned',
	'averageSpent',
	'reduceOverfunding',
	'resetAssigned',
	'resetAvailable'
]);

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
	spentLastMonth: (category) => category.history.lastMonthSpent,
	averageAssigned: (category) => category.history.avgAssigned,
	averageSpent: (category) => category.history.avgSpent,
	reduceOverfunding: (category) =>
		category.assigned - Math.min(category.history.overfunded, Math.max(0, category.available)),
	resetAssigned: () => 0,
	resetAvailable: (category) => category.assigned - category.available
};

function targetAssignedFor<C extends string, A extends string>(
	category: CategoryBudget<C, A>,
	mode: AutoAssignMode
): number {
	if (category.payment !== null && CARD_EXCLUDED_MODES.has(mode)) return category.assigned;
	return TARGET_ASSIGNER[mode](category);
}

export function planNeedsConfirmation<C extends string = string>(plan: AutoAssignPlan<C>): boolean {
	return (plan.nextReadyToAssign < 0 && plan.totalDelta > 0) || plan.createsOverspendingCount > 0;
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
		createsOverspendingCount,
		exceedsLimit: changes.length > MAX_PLAN_CHANGES
	};
}

const TIER_ORDER: Record<RecoveryDonorTier, number> = {
	surplus: 0,
	untargeted: 1,
	funded: 2,
	upcoming: 3
};

function compareNames(a: string, b: string): number {
	if (a === b) return 0;
	return a < b ? -1 : 1;
}

function baseTierOf<C extends string, A extends string>(
	category: CategoryBudget<C, A>,
	upcomingIds: ReadonlySet<C>
): Exclude<RecoveryDonorTier, 'surplus'> {
	if (category.target === null) return 'untargeted';
	return upcomingIds.has(category.id) ? 'upcoming' : 'funded';
}

function usableAmountOf<C extends string>(donor: RecoveryDonor<C>): number {
	return donor.tier === 'surplus' ? donor.overfunded : donor.available;
}

interface DonorSlice<C extends string> {
	readonly donor: RecoveryDonor<C>;
	readonly tier: RecoveryDonorTier;
	readonly usable: number;
}

function compareSlices<C extends string>(a: DonorSlice<C>, b: DonorSlice<C>): number {
	return (
		TIER_ORDER[a.tier] - TIER_ORDER[b.tier] ||
		b.usable - a.usable ||
		compareNames(a.donor.name, b.donor.name)
	);
}

function collectRecoveryDonors<C extends string, G extends string, A extends string>(
	budget: Budget<C, G, A>,
	deficit: number
): { donors: RecoveryDonor<C>[]; slices: DonorSlice<C>[] } {
	const upcomingIds = new Set<C>(budget.upcoming.map((item) => item.id));
	const donors: RecoveryDonor<C>[] = [];
	const slices: DonorSlice<C>[] = [];
	for (const group of budget.groups) {
		if (group.kind === 'creditCardPayments') continue;
		for (const category of group.categories) {
			if (category.payment !== null || category.available <= 0) continue;
			const overfunded = Math.min(Math.max(0, category.history.overfunded), category.available);
			const baseTier = baseTierOf(category, upcomingIds);
			const donor: RecoveryDonor<C> = {
				categoryId: category.id,
				name: category.name,
				assigned: category.assigned,
				available: category.available,
				take: Math.min(category.available, deficit),
				overfunded,
				tier: overfunded > 0 ? 'surplus' : baseTier
			};
			donors.push(donor);
			if (overfunded > 0) slices.push({ donor, tier: 'surplus', usable: overfunded });
			if (category.available > overfunded) {
				slices.push({ donor, tier: baseTier, usable: category.available - overfunded });
			}
		}
	}
	donors.sort(
		(a, b) =>
			TIER_ORDER[a.tier] - TIER_ORDER[b.tier] ||
			usableAmountOf(b) - usableAmountOf(a) ||
			compareNames(a.name, b.name)
	);
	slices.sort(compareSlices);
	return { donors, slices };
}

export function planRecoverReadyToAssign<C extends string, G extends string, A extends string>(
	budget: Budget<C, G, A>,
	maxNeededCents?: number
): RecoveryPlan<C> {
	const deficit = Math.max(0, maxNeededCents ?? -budget.readyToAssign.amount);
	const { donors, slices } = collectRecoveryDonors(budget, deficit);

	let remaining = deficit;
	const drawn = new Map<C, { donor: RecoveryDonor<C>; take: number }>();
	for (const slice of slices) {
		if (remaining <= 0) break;
		const take = Math.min(slice.usable, remaining);
		if (take <= 0) continue;
		const prior = drawn.get(slice.donor.categoryId);
		drawn.set(slice.donor.categoryId, {
			donor: slice.donor,
			take: (prior?.take ?? 0) + take
		});
		remaining -= take;
	}

	const autoChanges: PlannedCategoryChange<C>[] = [];
	for (const { donor, take } of drawn.values()) {
		autoChanges.push({
			categoryId: donor.categoryId,
			name: donor.name,
			before: donor.assigned,
			after: donor.assigned - take,
			delta: -take
		});
	}

	return {
		deficit,
		donors,
		autoChanges,
		coveredAmount: deficit - remaining,
		remainingDeficit: remaining,
		exceedsLimit: autoChanges.length > MAX_PLAN_CHANGES
	};
}
