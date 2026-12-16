import { addDays, addMonths, addMonthsToDate, dayOfMonth, monthOf, monthsBetween } from './dates';

export type CategoryKind = 'normal' | 'readyToAssign' | 'creditCardPayment';
export type GroupKind = 'normal' | 'readyToAssign' | 'creditCardPayments';

export type Target =
	| { kind: 'monthly'; amount: number; mode: 'refill' | 'setAside'; dueDay?: number }
	| { kind: 'byDate'; amount: number; firstDate: string; everyMonths?: number };

export const MAX_REPEAT_MONTHS = 120;

export function isRepeatInterval(months: number): boolean {
	return Number.isInteger(months) && months >= 1 && months <= MAX_REPEAT_MONTHS;
}

export interface TargetProgress {
	definition: Target;

	needed: number;

	progress: number;

	dueDate: string | null;
}

export interface BudgetInput<C extends string, G extends string, A extends string = string> {
	month: string;
	today: string;
	cutoverDate: string | null;

	groups: readonly {
		id: G;
		name: string;
		position: number;
		kind: GroupKind;
		hidden?: boolean | undefined;
	}[];
	categories: readonly {
		id: C;
		groupId: G;
		name: string;
		position: number;
		kind: CategoryKind;
		hidden?: boolean | undefined;
		target?: Target | undefined;

		accountId?: A | undefined;
	}[];
	assignments: readonly { month: string; categoryId: C; amount: number }[];

	monthlyTotals: readonly {
		month: string;
		accountId: A;
		bucket: C | 'uncategorized' | 'transfer';
		amount: number;
		count: number;
	}[];

	transactionsAfterToday: readonly { date: string; amount: number; categoryId: C | null }[];
}

export type AvailableStatus = 'funded' | 'underfunded' | 'overspent' | 'empty';

export interface CategoryBudget<C extends string, A extends string = string> {
	id: C;
	name: string;

	priorAvailable: number;
	assigned: number;
	activity: number;
	available: number;
	status: AvailableStatus;
	target: TargetProgress | null;

	payment: PaymentBudget<C, A> | null;
}

export interface PaymentBudget<C extends string, A extends string> {
	accountId: A;
	waitingOn: { id: C; name: string; amount: number }[];

	uncovered: number;
}

export interface GroupBudget<C extends string, G extends string, A extends string> {
	id: G;
	name: string;
	kind: 'normal' | 'creditCardPayments';
	assigned: number;
	activity: number;
	available: number;
	categories: CategoryBudget<C, A>[];
}

export interface Budget<C extends string, G extends string, A extends string = string> {
	month: string;

	firstMonth: string | null;

	readyToAssign: {
		amount: number;

		uncategorized: number;
	};

	uncategorizedCount: number;

	groups: GroupBudget<C, G, A>[];

	hidden: CategoryBudget<C, A>[];

	overspent: { id: C; name: string; available: number }[];

	upcoming: {
		id: C;
		name: string;
		dueDate: string;
		amount: number;
		overdue?: true;
		funded: boolean;
	}[];
}

const UPCOMING_DAYS = 30;

export function neededOf(category: Pick<CategoryBudget<string>, 'target' | 'payment'>): number {
	return category.payment?.uncovered ?? category.target?.needed ?? 0;
}

const sum = (
	rows: readonly CategoryBudget<string>[],
	field: 'assigned' | 'activity' | 'available'
) => rows.reduce((total, row) => total + row[field], 0);

function statusOf(available: number, target: TargetProgress | null): AvailableStatus {
	if (available < 0) return 'overspent';
	if (target !== null) return target.needed > 0 ? 'underfunded' : 'funded';
	return available > 0 ? 'funded' : 'empty';
}

function progressOf(
	definition: Target,
	month: string,
	numbers: { priorAvailable: number; assigned: number }
): TargetProgress {
	let goal: number;
	let funded: number;
	let dueDate: string | null = null;
	if (definition.kind === 'byDate') {
		const due = byDateDue(definition, month);
		dueDate = due;

		const monthsLeft = Math.max(1, monthsBetween(month, monthOf(due)) + 1);
		goal = Math.ceil((definition.amount - numbers.priorAvailable) / monthsLeft);
		funded = numbers.assigned;
	} else {
		goal = definition.amount;
		funded =
			definition.mode === 'setAside' ? numbers.assigned : numbers.priorAvailable + numbers.assigned;
	}
	return {
		definition,
		needed: Math.max(0, goal - funded),
		progress: goal <= 0 ? 1 : Math.min(1, Math.max(0, funded / goal)),
		dueDate
	};
}

function nextDue(target: Target, today: string): string | null {
	if (target.kind === 'monthly') {
		if (target.dueDay === undefined) return null;
		for (let ahead = 0; ahead <= 2; ahead++) {
			const date = dayOfMonth(addMonths(monthOf(today), ahead), target.dueDay);
			if (date >= today) return date;
		}
		return null;
	}
	const every = target.everyMonths;
	if (target.firstDate >= today || every === undefined || every < 1) return target.firstDate;
	const behind = monthsBetween(monthOf(target.firstDate), monthOf(today));
	for (let step = Math.ceil(behind / every); ; step++) {
		const date = addMonthsToDate(target.firstDate, step * every);
		if (date >= today) return date;
	}
}

function byDateDue(definition: Extract<Target, { kind: 'byDate' }>, month: string): string {
	const every = definition.everyMonths;
	const behind = monthsBetween(monthOf(definition.firstDate), month);
	if (every === undefined || every < 1 || behind <= 0) return definition.firstDate;
	return addMonthsToDate(definition.firstDate, Math.ceil(behind / every) * every);
}

interface CategorySums {
	now: number;
	through: number;
}

interface MonthSums<C extends string> {
	month: string;
	assigned: Map<C, CategorySums>;
	activity: Map<C, CategorySums>;
}

function addAmount<C extends string>(map: Map<C, number>, key: C, amount: number) {
	map.set(key, (map.get(key) ?? 0) + amount);
}

function addCategorySum<C extends string>(
	map: Map<C, CategorySums>,
	key: C,
	amount: number,
	isNow: boolean
) {
	const existing = map.get(key);
	if (existing === undefined) {
		map.set(key, { now: isNow ? amount : 0, through: amount });
		return;
	}
	existing.through += amount;
	if (isNow) existing.now += amount;
}

function accumulateActivity<C extends string>(
	buckets: readonly MonthSums<C>[],
	baseActivity: Map<C, number>,
	firstViewed: string,
	lastViewed: string,
	row: { month: string; bucket: C | 'uncategorized' | 'transfer'; amount: number },
	payment: C | undefined
) {
	if (row.month > lastViewed) return;
	const categorized =
		row.bucket !== 'uncategorized' && row.bucket !== 'transfer' ? row.bucket : undefined;
	if (categorized === undefined && payment === undefined) return;
	if (row.month < firstViewed) {
		if (categorized !== undefined) addAmount(baseActivity, categorized, row.amount);
		if (payment !== undefined) addAmount(baseActivity, payment, -row.amount);
		return;
	}
	for (const bucket of buckets) {
		if (row.month > bucket.month) continue;
		const isNow = row.month === bucket.month;
		if (categorized !== undefined) addCategorySum(bucket.activity, categorized, row.amount, isNow);
		if (payment !== undefined) addCategorySum(bucket.activity, payment, -row.amount, isNow);
	}
}

function accumulateCardTotal<A extends string>(
	cardBalance: Map<A, number>,
	cardSpent: Map<A, Map<string, number>>,
	accountId: A,
	bucket: string,
	amount: number
) {
	cardBalance.set(accountId, (cardBalance.get(accountId) ?? 0) + amount);
	let spent = cardSpent.get(accountId);
	if (spent === undefined) {
		spent = new Map<string, number>();
		cardSpent.set(accountId, spent);
	}
	spent.set(bucket, (spent.get(bucket) ?? 0) - amount);
}

function accumulateAssignment<C extends string>(
	buckets: readonly MonthSums<C>[],
	baseAssigned: Map<C, number>,
	firstViewed: string,
	lastViewed: string,
	row: { month: string; categoryId: C; amount: number }
) {
	if (row.month > lastViewed) return;
	if (row.month < firstViewed) {
		addAmount(baseAssigned, row.categoryId, row.amount);
		return;
	}
	for (const bucket of buckets) {
		if (row.month <= bucket.month) {
			addCategorySum(bucket.assigned, row.categoryId, row.amount, row.month === bucket.month);
		}
	}
}

interface IndexedBudget<C extends string, A extends string> {
	sumsByMonth: Map<string, MonthSums<C>>;
	baseAssigned: Map<C, number>;
	baseActivity: Map<C, number>;
	cardBalance: Map<A, number>;
	cardSpent: Map<A, Map<string, number>>;
	readyToAssign: { amount: number; uncategorized: number };
	uncategorizedCount: number;
}

function indexBudgetInputs<C extends string, G extends string, A extends string>(
	input: BudgetInput<C, G, A>,
	viewedMonths: readonly string[],
	paymentCategoryOf: ReadonlyMap<A, C>,
	readyToAssignIds: ReadonlySet<string>
): IndexedBudget<C, A> {
	const sortedViewed = viewedMonths.toSorted();
	const firstViewed = sortedViewed[0] ?? input.month;
	const lastViewed = sortedViewed[sortedViewed.length - 1] ?? input.month;
	const buckets: MonthSums<C>[] = sortedViewed.map((viewed) => ({
		month: viewed,
		assigned: new Map<C, CategorySums>(),
		activity: new Map<C, CategorySums>()
	}));
	const sumsByMonth = new Map<string, MonthSums<C>>(
		buckets.map((bucket) => [bucket.month, bucket])
	);
	const baseAssigned = new Map<C, number>();
	const baseActivity = new Map<C, number>();

	let totalAssigned = 0;
	for (const row of input.assignments) {
		totalAssigned += row.amount;
		accumulateAssignment(buckets, baseAssigned, firstViewed, lastViewed, row);
	}

	let rtaIncome = 0;
	let uncategorized = 0;
	let uncategorizedCount = 0;
	const cardBalance = new Map<A, number>();
	const cardSpent = new Map<A, Map<string, number>>();
	for (const row of input.monthlyTotals) {
		if (row.bucket === 'uncategorized') {
			uncategorized += row.amount;
			uncategorizedCount += row.count;
		} else if (readyToAssignIds.has(row.bucket)) {
			rtaIncome += row.amount;
		}
		const payment = paymentCategoryOf.get(row.accountId);
		accumulateActivity(buckets, baseActivity, firstViewed, lastViewed, row, payment);
		if (payment !== undefined && row.month <= input.month) {
			accumulateCardTotal(cardBalance, cardSpent, row.accountId, row.bucket, row.amount);
		}
	}

	for (const transaction of input.transactionsAfterToday) {
		if (transaction.amount <= 0 || transaction.date <= input.today) continue;
		if (transaction.categoryId === null) uncategorized -= transaction.amount;
		else if (readyToAssignIds.has(transaction.categoryId)) rtaIncome -= transaction.amount;
	}

	return {
		sumsByMonth,
		baseAssigned,
		baseActivity,
		cardBalance,
		cardSpent,
		readyToAssign: { amount: rtaIncome + uncategorized - totalAssigned, uncategorized },
		uncategorizedCount
	};
}

const byPosition = (a: { position: number }, b: { position: number }) => a.position - b.position;

function buildCategoryRow<C extends string, G extends string, A extends string>(
	c: BudgetInput<C, G, A>['categories'][number],
	sums: MonthSums<C>,
	baseAssigned: ReadonlyMap<C, number>,
	baseActivity: ReadonlyMap<C, number>,
	viewed: string
): CategoryBudget<C, A> {
	const a = sums.assigned.get(c.id);
	const t = sums.activity.get(c.id);
	const assigned = a?.now ?? 0;
	const activity = t?.now ?? 0;
	const available =
		(baseAssigned.get(c.id) ?? 0) +
		(a?.through ?? 0) +
		(baseActivity.get(c.id) ?? 0) +
		(t?.through ?? 0);
	const priorAvailable = available - assigned - activity;
	const target =
		c.target === undefined ? null : progressOf(c.target, viewed, { priorAvailable, assigned });
	return {
		id: c.id,
		name: c.name,
		priorAvailable,
		assigned,
		activity,
		available,
		status: statusOf(available, target),
		target,
		payment: null
	};
}

interface UpcomingMeta {
	dueDate: string;
	overdue: boolean;
	dueMonth: string;
}

function collectUpcomingMeta<C extends string, G extends string, A extends string>(
	input: BudgetInput<C, G, A>
) {
	const windowEnd = addDays(input.today, UPCOMING_DAYS);
	const upcomingMeta = new Map<C, UpcomingMeta>();
	const viewedMonths = new Set<string>([input.month]);
	for (const c of input.categories) {
		if (c.kind === 'readyToAssign' || c.target === undefined) continue;
		const dueDate = nextDue(c.target, input.today);
		if (dueDate === null || dueDate >= windowEnd) continue;
		const overdue = dueDate < input.today;
		const dueMonth = monthOf(overdue ? input.today : dueDate);
		upcomingMeta.set(c.id, { dueDate, overdue, dueMonth });
		viewedMonths.add(dueMonth);
	}
	return { upcomingMeta, viewedMonths: [...viewedMonths] };
}

function groupCategories<C extends string, G extends string, A extends string>(
	categories: BudgetInput<C, G, A>['categories']
) {
	const byGroup = new Map<G, BudgetInput<C, G, A>['categories'][number][]>();
	const readyToAssignIds = new Set<string>();
	const paymentCategoryOf = new Map<A, C>();
	for (const c of categories) {
		if (c.kind === 'readyToAssign') {
			readyToAssignIds.add(c.id);
			continue;
		}
		if (c.kind === 'creditCardPayment' && c.accountId !== undefined) {
			paymentCategoryOf.set(c.accountId, c.id);
		}
		let list = byGroup.get(c.groupId);
		if (list === undefined) {
			list = [];
			byGroup.set(c.groupId, list);
		}
		list.push(c);
	}
	for (const list of byGroup.values()) list.sort(byPosition);
	return { byGroup, readyToAssignIds, paymentCategoryOf };
}

function buildPaymentBudget<C extends string, G extends string, A extends string>(
	accountId: A,
	available: number,
	cardBalance: ReadonlyMap<A, number>,
	cardSpent: ReadonlyMap<A, ReadonlyMap<string, number>>,
	normalInTableOrder: readonly BudgetInput<C, G, A>['categories'][number][],
	shortOf: Map<C, number>
): PaymentBudget<C, A> {
	const balance = cardBalance.get(accountId) ?? 0;
	const spentIn = cardSpent.get(accountId);
	const waitingOn: PaymentBudget<C, A>['waitingOn'] = [];
	if (spentIn !== undefined) {
		for (const c of normalInTableOrder) {
			const short = shortOf.get(c.id) ?? 0;
			const amount = Math.min(short, spentIn.get(c.id) ?? 0);
			if (amount <= 0) continue;
			shortOf.set(c.id, short - amount);
			waitingOn.push({ id: c.id, name: c.name, amount });
		}
	}
	return { accountId, waitingOn, uncovered: Math.max(0, -balance - available) };
}

function buildUpcomingEntry<C extends string, G extends string, A extends string>(
	c: BudgetInput<C, G, A>['categories'][number],
	row: CategoryBudget<C, A>,
	meta: UpcomingMeta | undefined,
	indexed: IndexedBudget<C, A>,
	month: string
): Budget<C, G, A>['upcoming'][number] | undefined {
	if (meta === undefined || c.target === undefined) return undefined;
	const due =
		meta.dueMonth === month
			? row
			: buildCategoryRow(
					c,
					indexed.sumsByMonth.get(meta.dueMonth) as MonthSums<C>,
					indexed.baseAssigned,
					indexed.baseActivity,
					meta.dueMonth
				);
	if (meta.overdue && due.target?.needed === 0) return undefined;
	return {
		id: c.id,
		name: c.name,
		dueDate: meta.dueDate,
		amount: c.target.amount,
		...(meta.overdue ? { overdue: true as const } : {}),
		funded: due.available >= 0 && due.target?.needed === 0
	};
}

function buildShortOf<C extends string, G extends string, A extends string>(
	normalInTableOrder: readonly BudgetInput<C, G, A>['categories'][number][],
	indexed: IndexedBudget<C, A>,
	monthSums: MonthSums<C>
): Map<C, number> {
	const shortOf = new Map<C, number>();
	for (const c of normalInTableOrder) {
		const available =
			(indexed.baseAssigned.get(c.id) ?? 0) +
			(monthSums.assigned.get(c.id)?.through ?? 0) +
			(indexed.baseActivity.get(c.id) ?? 0) +
			(monthSums.activity.get(c.id)?.through ?? 0);
		if (available < 0) shortOf.set(c.id, -available);
	}
	return shortOf;
}

function populateGroup<C extends string, G extends string, A extends string>(
	group: BudgetInput<C, G, A>['groups'][number],
	members: readonly BudgetInput<C, G, A>['categories'][number][],
	context: {
		month: string;
		monthSums: MonthSums<C>;
		indexed: IndexedBudget<C, A>;
		upcomingMeta: ReadonlyMap<C, UpcomingMeta>;
		normalInTableOrder: readonly BudgetInput<C, G, A>['categories'][number][];
		shortOf: Map<C, number>;
		hidden: CategoryBudget<C, A>[];
		upcoming: Budget<C, G, A>['upcoming'];
		overspent: Budget<C, G, A>['overspent'];
	}
): GroupBudget<C, G, A> | undefined {
	const shownAndHidden: CategoryBudget<C, A>[] = [];
	const shown: CategoryBudget<C, A>[] = [];
	for (const c of members) {
		const row = buildCategoryRow(
			c,
			context.monthSums,
			context.indexed.baseAssigned,
			context.indexed.baseActivity,
			context.month
		);
		if (c.kind === 'creditCardPayment' && c.accountId !== undefined) {
			row.payment = buildPaymentBudget(
				c.accountId,
				row.available,
				context.indexed.cardBalance,
				context.indexed.cardSpent,
				context.normalInTableOrder,
				context.shortOf
			);
		}
		shownAndHidden.push(row);
		const isHidden = group.hidden === true || c.hidden === true;
		(isHidden ? context.hidden : shown).push(row);
		const soon = buildUpcomingEntry(
			c,
			row,
			context.upcomingMeta.get(c.id),
			context.indexed,
			context.month
		);
		if (soon !== undefined) context.upcoming.push(soon);
		if (row.available < 0) {
			context.overspent.push({ id: row.id, name: row.name, available: row.available });
		}
	}
	if (group.hidden === true || group.kind === 'readyToAssign') return undefined;
	return {
		id: group.id,
		name: group.name,
		kind: group.kind,
		assigned: sum(shownAndHidden, 'assigned'),
		activity: sum(shownAndHidden, 'activity'),
		available: sum(shownAndHidden, 'available'),
		categories: shown
	};
}

export function computeBudget<C extends string, G extends string, A extends string>(
	input: BudgetInput<C, G, A>
): Budget<C, G, A> {
	const { month } = input;
	const { byGroup, readyToAssignIds, paymentCategoryOf } = groupCategories(input.categories);
	const { upcomingMeta, viewedMonths } = collectUpcomingMeta(input);
	const indexed = indexBudgetInputs(input, viewedMonths, paymentCategoryOf, readyToAssignIds);
	const monthSums = indexed.sumsByMonth.get(month) as MonthSums<C>;

	const groupPosition = new Map<G, number>(input.groups.map((g) => [g.id, g.position]));
	const normalInTableOrder = input.categories
		.filter((c) => c.kind === 'normal')
		.toSorted(
			(a, b) =>
				(groupPosition.get(a.groupId) ?? 0) - (groupPosition.get(b.groupId) ?? 0) ||
				a.position - b.position
		);
	const shortOf = buildShortOf(normalInTableOrder, indexed, monthSums);

	const groups: GroupBudget<C, G, A>[] = [];
	const hidden: CategoryBudget<C, A>[] = [];
	const upcoming: Budget<C, G, A>['upcoming'] = [];
	const overspent: Budget<C, G, A>['overspent'] = [];
	const context = {
		month,
		monthSums,
		indexed,
		upcomingMeta,
		normalInTableOrder,
		shortOf,
		hidden,
		upcoming,
		overspent
	};
	for (const group of input.groups.toSorted(byPosition)) {
		if (group.kind === 'readyToAssign') continue;
		const built = populateGroup(group, byGroup.get(group.id) ?? [], context);
		if (built !== undefined) groups.push(built);
	}

	return {
		month,
		firstMonth: input.cutoverDate === null ? null : monthOf(input.cutoverDate),
		readyToAssign: indexed.readyToAssign,
		uncategorizedCount: indexed.uncategorizedCount,
		groups,
		hidden,
		overspent,
		upcoming: upcoming.toSorted(byDueDate)
	};
}

function byDueDate(a: { dueDate: string }, b: { dueDate: string }) {
	if (a.dueDate === b.dueDate) return 0;
	return a.dueDate < b.dueDate ? -1 : 1;
}

export type BudgetChange<C extends string> =
	| { kind: 'setAssigned'; categoryId: C; amount: number }
	| { kind: 'assignNeeded' | 'cover'; categoryId: C }
	| { kind: 'moveMoney'; fromCategoryId: C; toCategoryId: C; amount: number };

function projectedCategory<C extends string, A extends string>(
	row: CategoryBudget<C, A>,
	month: string,
	assigned: number
): CategoryBudget<C, A> | undefined {
	const available = row.available + (assigned - row.assigned);
	if (row.payment || row.assigned < 0 || assigned < 0 || available < 0) return;
	if (![assigned, available].every(Number.isSafeInteger)) return;
	const definition = row.target?.definition;
	if (definition?.kind === 'byDate') return;
	const target = definition
		? progressOf(definition, month, { priorAvailable: row.priorAvailable, assigned })
		: null;
	return { ...row, assigned, available, target, status: statusOf(available, target) };
}

function projectAssignment<C extends string, G extends string, A extends string>(
	view: Budget<C, G, A>,
	id: C,
	amount: (row: CategoryBudget<C, A>) => number
): Budget<C, G, A> | undefined {
	const group = view.groups.find(
		(g) => g.kind === 'normal' && g.categories.some((c) => c.id === id)
	);
	const row = group?.categories.find((c) => c.id === id);
	if (!group || !row) return;
	const all = [...view.groups.flatMap((g) => g.categories), ...view.hidden];
	if (all.some((c) => c.payment?.waitingOn.some((item) => item.id === id))) return;
	if (view.upcoming.some((item) => item.id === id && monthOf(item.dueDate) !== view.month)) return;
	const next = projectedCategory(row, view.month, amount(row));
	if (!next) return;
	const delta = next.assigned - row.assigned;
	const assigned = group.assigned + delta;
	const available = group.available + delta;
	const ready = view.readyToAssign.amount - delta;
	if (![assigned, available, ready].every(Number.isSafeInteger)) return;
	const categories = group.categories.map((c) => (c === row ? next : c));
	return {
		...view,
		groups: view.groups.map((g) => (g === group ? { ...g, assigned, available, categories } : g)),
		readyToAssign: { ...view.readyToAssign, amount: ready },
		overspent: view.overspent.filter((item) => item.id !== id),
		upcoming: view.upcoming.map((item) =>
			item.id === id ? { ...item, funded: next.target?.needed === 0 } : item
		)
	};
}

export function applyAssignedDelta<C extends string, G extends string, A extends string>(
	view: Budget<C, G, A>,
	today: string,
	change: BudgetChange<C>
): Budget<C, G, A> | undefined {
	if (view.month !== monthOf(today) || !view.firstMonth || view.month < view.firstMonth) return;
	if (change.kind === 'moveMoney') {
		const { fromCategoryId, toCategoryId, amount } = change;
		if (fromCategoryId === toCategoryId || amount <= 0) return;
		const debit = projectAssignment(view, fromCategoryId, (row) => row.assigned - amount);
		return debit && projectAssignment(debit, toCategoryId, (row) => row.assigned + amount);
	}
	const next = projectAssignment(view, change.categoryId, (row) => {
		switch (change.kind) {
			case 'setAssigned':
				return change.amount;
			case 'cover':
				return row.assigned + Math.max(0, -row.available);
			case 'assignNeeded':
				return row.assigned + neededOf(row);
		}
	});
	if (next && next.readyToAssign.amount >= 0) return next;
}
