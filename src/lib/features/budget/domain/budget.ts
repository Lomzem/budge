import {
	addDays,
	addMonths,
	addMonthsToDate,
	dayOfMonth,
	monthOf,
	monthsBetween
} from '../../../shared/domain/date';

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

export interface CategoryHistory {
	lastMonthAssigned: number;
	lastMonthSpent: number;
	avgAssigned: number;
	avgSpent: number;
	overfunded: number;
}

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
	history: CategoryHistory;
}

export interface ReadyToAssignBreakdown {
	income: number;
	uncategorized: number;
	assignedThisMonth: number;
	assignedOtherMonths: number;
	futureIncomeExcluded: number;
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
		breakdown: ReadyToAssignBreakdown;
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
const HISTORY_WINDOW_MONTHS = 12;

const EMPTY_HISTORY: CategoryHistory = {
	lastMonthAssigned: 0,
	lastMonthSpent: 0,
	avgAssigned: 0,
	avgSpent: 0,
	overfunded: 0
};

export function neededOf(category: Pick<CategoryBudget<string>, 'target' | 'payment'>): number {
	return category.payment?.uncovered ?? category.target?.needed ?? 0;
}

export function overfundedOf(
	available: number,
	assigned: number,
	target: TargetProgress | null,
	isCardPayment: boolean
): number {
	if (isCardPayment || target === null || target.needed > 0 || available <= 0) return 0;
	if (target.definition.kind === 'monthly' && target.definition.mode === 'setAside') {
		return Math.min(available, Math.max(0, assigned - target.definition.amount));
	}
	return Math.max(0, available - target.definition.amount);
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

interface MonthSums {
	month: string;
	nowAssigned: Float64Array;
	throughAssigned: Float64Array;
	nowActivity: Float64Array;
	throughActivity: Float64Array;
}

function monthNumber(month: string): number {
	return (
		((month.charCodeAt(0) - 48) * 1000 +
			(month.charCodeAt(1) - 48) * 100 +
			(month.charCodeAt(2) - 48) * 10 +
			(month.charCodeAt(3) - 48)) *
			12 +
		(month.charCodeAt(5) - 48) * 10 +
		(month.charCodeAt(6) - 48) -
		1
	);
}

function addAt(arr: Float64Array, index: number, delta: number) {
	arr[index] = (arr[index] ?? 0) + delta;
}

function createMonthSums(month: string, catCount: number): MonthSums {
	return {
		month,
		nowAssigned: new Float64Array(catCount),
		throughAssigned: new Float64Array(catCount),
		nowActivity: new Float64Array(catCount),
		throughActivity: new Float64Array(catCount)
	};
}

function accumulateActivityRow(
	buckets: readonly MonthSums[],
	baseAvailable: Float64Array,
	firstViewed: string,
	rowMonth: string,
	amount: number,
	catIdx: number | undefined,
	payCatIdx: number | undefined
) {
	if (rowMonth < firstViewed) {
		if (catIdx !== undefined) addAt(baseAvailable, catIdx, amount);
		if (payCatIdx !== undefined) addAt(baseAvailable, payCatIdx, -amount);
		return;
	}
	for (const bucket of buckets) {
		if (rowMonth > bucket.month) continue;
		const isNow = rowMonth === bucket.month;
		if (catIdx !== undefined) {
			addAt(bucket.throughActivity, catIdx, amount);
			if (isNow) addAt(bucket.nowActivity, catIdx, amount);
		}
		if (payCatIdx !== undefined) {
			addAt(bucket.throughActivity, payCatIdx, -amount);
			if (isNow) addAt(bucket.nowActivity, payCatIdx, -amount);
		}
	}
}

function accumulateAssignmentRow(
	buckets: readonly MonthSums[],
	baseAvailable: Float64Array,
	firstViewed: string,
	rowMonth: string,
	amount: number,
	catIdx: number
) {
	if (rowMonth < firstViewed) {
		addAt(baseAvailable, catIdx, amount);
		return;
	}
	for (const bucket of buckets) {
		if (rowMonth > bucket.month) continue;
		addAt(bucket.throughAssigned, catIdx, amount);
		if (rowMonth === bucket.month) addAt(bucket.nowAssigned, catIdx, amount);
	}
}

interface HistoryAccumulator {
	windowFirstMonth: string;
	windowFirstNum: number;
	trackEarliest: boolean;
	assignedSlots: Float64Array;
	activitySlots: Float64Array;
	earliestPriorMonth: string | null;
}

function createHistoryAccumulator(
	month: string,
	cutoverDate: string | null,
	catCount: number
): HistoryAccumulator {
	return {
		windowFirstMonth: addMonths(month, -HISTORY_WINDOW_MONTHS),
		windowFirstNum: monthNumber(month) - HISTORY_WINDOW_MONTHS,
		trackEarliest: cutoverDate === null,
		assignedSlots: new Float64Array(catCount * HISTORY_WINDOW_MONTHS),
		activitySlots: new Float64Array(catCount * HISTORY_WINDOW_MONTHS),
		earliestPriorMonth: null
	};
}

function recordPriorMonth(history: HistoryAccumulator, rowMonth: string) {
	if (!history.trackEarliest) return;
	if (history.earliestPriorMonth === null || rowMonth < history.earliestPriorMonth) {
		history.earliestPriorMonth = rowMonth;
	}
}

interface IndexedBudget<C extends string, A extends string> {
	catCount: number;
	categoryIndex: Map<C, number>;
	cardAccountIndex: Map<A, number>;
	monthSums: MonthSums;
	sumsByMonth: Map<string, MonthSums>;
	baseAvailable: Float64Array;
	cardBalance: Float64Array;
	cardSpent: Float64Array;
	history: HistoryAccumulator;
	windowMonths: number;
	firstWindowSlot: number;
	readyToAssign: {
		amount: number;
		uncategorized: number;
		breakdown: ReadyToAssignBreakdown;
	};
	uncategorizedCount: number;
}

function resolveHistoryWindow(
	month: string,
	cutoverDate: string | null,
	earliestPriorMonth: string | null
) {
	const firstMonth = cutoverDate === null ? null : monthOf(cutoverDate);
	const effectiveFirst = firstMonth ?? earliestPriorMonth;
	if (effectiveFirst === null || effectiveFirst >= month) {
		return { windowMonths: 0, firstWindowSlot: HISTORY_WINDOW_MONTHS };
	}
	const twelveMonthsAgo = addMonths(month, -HISTORY_WINDOW_MONTHS);
	const windowStart = effectiveFirst > twelveMonthsAgo ? effectiveFirst : twelveMonthsAgo;
	const windowMonths = monthsBetween(windowStart, month);
	return { windowMonths, firstWindowSlot: HISTORY_WINDOW_MONTHS - windowMonths };
}

function indexAssignments<C extends string, G extends string, A extends string>(
	input: BudgetInput<C, G, A>,
	buckets: readonly MonthSums[],
	baseAvailable: Float64Array,
	firstViewed: string,
	lastViewed: string,
	categoryIndex: ReadonlyMap<C, number>,
	history: HistoryAccumulator
) {
	let assignedThisMonth = 0;
	let assignedOtherMonths = 0;
	const { month } = input;
	const { windowFirstMonth, windowFirstNum, assignedSlots } = history;
	for (const row of input.assignments) {
		const rowMonth = row.month;
		const amount = row.amount;
		if (rowMonth === month) assignedThisMonth += amount;
		else assignedOtherMonths += amount;
		if (rowMonth < month) recordPriorMonth(history, rowMonth);
		const catIdx = categoryIndex.get(row.categoryId);
		if (catIdx === undefined) continue;
		if (rowMonth >= windowFirstMonth && rowMonth < month) {
			addAt(
				assignedSlots,
				catIdx * HISTORY_WINDOW_MONTHS + (monthNumber(rowMonth) - windowFirstNum),
				amount
			);
		}
		if (rowMonth <= lastViewed) {
			accumulateAssignmentRow(buckets, baseAvailable, firstViewed, rowMonth, amount, catIdx);
		}
	}
	return { assignedThisMonth, assignedOtherMonths };
}

function recordCardActivity(
	cardBalance: Float64Array,
	cardSpent: Float64Array,
	catCount: number,
	ccIdx: number,
	catIdx: number | undefined,
	amount: number
) {
	addAt(cardBalance, ccIdx, amount);
	if (catIdx !== undefined) addAt(cardSpent, ccIdx * catCount + catIdx, -amount);
}

function indexMonthlyTotals<C extends string, G extends string, A extends string>(
	input: BudgetInput<C, G, A>,
	buckets: readonly MonthSums[],
	baseAvailable: Float64Array,
	firstViewed: string,
	lastViewed: string,
	categoryIndex: ReadonlyMap<string, number>,
	cardAccountIndex: ReadonlyMap<A, number>,
	cardPaymentCatIdx: readonly number[],
	readyToAssignIds: ReadonlySet<string>,
	history: HistoryAccumulator
) {
	let rawIncome = 0;
	let rawUncategorized = 0;
	let uncategorizedCount = 0;
	const catCount = categoryIndex.size;
	const cardBalance = new Float64Array(cardAccountIndex.size);
	const cardSpent = new Float64Array(cardAccountIndex.size * catCount);
	const { month } = input;
	const { windowFirstMonth, windowFirstNum, activitySlots } = history;
	for (const row of input.monthlyTotals) {
		const rowMonth = row.month;
		const amount = row.amount;
		if (rowMonth < month) recordPriorMonth(history, rowMonth);
		const catIdx = categoryIndex.get(row.bucket);
		if (catIdx === undefined) {
			if (row.bucket === 'uncategorized') {
				rawUncategorized += amount;
				uncategorizedCount += row.count;
			} else if (readyToAssignIds.has(row.bucket)) {
				rawIncome += amount;
			}
		} else if (rowMonth >= windowFirstMonth && rowMonth < month) {
			addAt(
				activitySlots,
				catIdx * HISTORY_WINDOW_MONTHS + (monthNumber(rowMonth) - windowFirstNum),
				amount
			);
		}
		const ccIdx = cardAccountIndex.get(row.accountId);
		const payCatIdx = ccIdx === undefined ? undefined : cardPaymentCatIdx[ccIdx];
		if (ccIdx !== undefined && rowMonth <= month) {
			recordCardActivity(cardBalance, cardSpent, catCount, ccIdx, catIdx, amount);
		}
		if (rowMonth <= lastViewed && (catIdx !== undefined || payCatIdx !== undefined)) {
			accumulateActivityRow(
				buckets,
				baseAvailable,
				firstViewed,
				rowMonth,
				amount,
				catIdx,
				payCatIdx
			);
		}
	}
	return { rawIncome, rawUncategorized, uncategorizedCount, cardBalance, cardSpent };
}

function indexBudgetInputs<C extends string, G extends string, A extends string>(
	input: BudgetInput<C, G, A>,
	viewedMonths: readonly string[],
	categoryIndex: Map<C, number>,
	cardAccountIndex: Map<A, number>,
	cardPaymentCatIdx: readonly number[],
	readyToAssignIds: ReadonlySet<string>
): IndexedBudget<C, A> {
	const catCount = categoryIndex.size;
	const sortedViewed = viewedMonths.toSorted();
	const firstViewed = sortedViewed[0] ?? input.month;
	const lastViewed = sortedViewed[sortedViewed.length - 1] ?? input.month;
	const buckets: MonthSums[] = sortedViewed.map((viewed) => createMonthSums(viewed, catCount));
	const sumsByMonth = new Map<string, MonthSums>();
	let monthSums: MonthSums | undefined;
	for (const bucket of buckets) {
		sumsByMonth.set(bucket.month, bucket);
		if (bucket.month === input.month) monthSums = bucket;
	}
	monthSums ??= createMonthSums(input.month, catCount);
	const baseAvailable = new Float64Array(catCount);
	const history = createHistoryAccumulator(input.month, input.cutoverDate, catCount);

	const { assignedThisMonth, assignedOtherMonths } = indexAssignments(
		input,
		buckets,
		baseAvailable,
		firstViewed,
		lastViewed,
		categoryIndex,
		history
	);
	const { rawIncome, rawUncategorized, uncategorizedCount, cardBalance, cardSpent } =
		indexMonthlyTotals(
			input,
			buckets,
			baseAvailable,
			firstViewed,
			lastViewed,
			categoryIndex,
			cardAccountIndex,
			cardPaymentCatIdx,
			readyToAssignIds,
			history
		);

	let futureRtaIncome = 0;
	let futureUncategorizedIncome = 0;
	for (const transaction of input.transactionsAfterToday) {
		if (transaction.amount <= 0 || transaction.date <= input.today) continue;
		if (transaction.categoryId === null) futureUncategorizedIncome += transaction.amount;
		else if (readyToAssignIds.has(transaction.categoryId)) futureRtaIncome += transaction.amount;
	}

	const futureIncomeExcluded = futureRtaIncome + futureUncategorizedIncome;
	const uncategorized = rawUncategorized - futureUncategorizedIncome;
	const amount =
		rawIncome + rawUncategorized - futureIncomeExcluded - assignedThisMonth - assignedOtherMonths;
	const { windowMonths, firstWindowSlot } = resolveHistoryWindow(
		input.month,
		input.cutoverDate,
		history.earliestPriorMonth
	);

	return {
		catCount,
		categoryIndex,
		cardAccountIndex,
		monthSums,
		sumsByMonth,
		baseAvailable,
		cardBalance,
		cardSpent,
		history,
		windowMonths,
		firstWindowSlot,
		readyToAssign: {
			amount,
			uncategorized,
			breakdown: {
				income: rawIncome,
				uncategorized: rawUncategorized,
				assignedThisMonth,
				assignedOtherMonths,
				futureIncomeExcluded
			}
		},
		uncategorizedCount
	};
}

const byPosition = (a: { position: number }, b: { position: number }) => a.position - b.position;

function averageSlotSum(
	slots: Float64Array,
	baseOffset: number,
	firstSlot: number,
	windowMonths: number,
	spendingOnly: boolean
): number {
	if (windowMonths <= 0) return 0;
	let total = 0;
	for (let i = firstSlot; i < HISTORY_WINDOW_MONTHS; i++) {
		const value = slots[baseOffset + i] ?? 0;
		total += spendingOnly ? Math.max(0, -value) : value;
	}
	return Math.round(total / windowMonths) || 0;
}

function buildCategoryHistory<C extends string, A extends string>(
	catIdx: number,
	isCardPayment: boolean,
	available: number,
	assigned: number,
	target: TargetProgress | null,
	indexed: IndexedBudget<C, A>
): CategoryHistory {
	const baseOffset = catIdx * HISTORY_WINDOW_MONTHS;
	const lastSlot = baseOffset + HISTORY_WINDOW_MONTHS - 1;
	const lastMonthAssigned = indexed.history.assignedSlots[lastSlot] ?? 0;
	const lastMonthSpent = isCardPayment
		? 0
		: Math.max(0, -(indexed.history.activitySlots[lastSlot] ?? 0));
	return {
		lastMonthAssigned,
		lastMonthSpent,
		avgAssigned: averageSlotSum(
			indexed.history.assignedSlots,
			baseOffset,
			indexed.firstWindowSlot,
			indexed.windowMonths,
			false
		),
		avgSpent: isCardPayment
			? 0
			: averageSlotSum(
					indexed.history.activitySlots,
					baseOffset,
					indexed.firstWindowSlot,
					indexed.windowMonths,
					true
				),
		overfunded: overfundedOf(available, assigned, target, isCardPayment)
	};
}

function buildCategoryRow<C extends string, G extends string, A extends string>(
	c: BudgetInput<C, G, A>['categories'][number],
	sums: MonthSums,
	indexed: IndexedBudget<C, A>,
	viewed: string,
	includeHistory: boolean
): CategoryBudget<C, A> {
	const catIdx = indexed.categoryIndex.get(c.id) ?? -1;
	const assigned = catIdx >= 0 ? (sums.nowAssigned[catIdx] ?? 0) : 0;
	const activity = catIdx >= 0 ? (sums.nowActivity[catIdx] ?? 0) : 0;
	const available =
		catIdx >= 0
			? (indexed.baseAvailable[catIdx] ?? 0) +
				(sums.throughAssigned[catIdx] ?? 0) +
				(sums.throughActivity[catIdx] ?? 0)
			: 0;
	const priorAvailable = available - assigned - activity;
	const target =
		c.target === undefined ? null : progressOf(c.target, viewed, { priorAvailable, assigned });
	const history =
		includeHistory && catIdx >= 0
			? buildCategoryHistory(
					catIdx,
					c.kind === 'creditCardPayment',
					available,
					assigned,
					target,
					indexed
				)
			: EMPTY_HISTORY;
	return {
		id: c.id,
		name: c.name,
		priorAvailable,
		assigned,
		activity,
		available,
		status: statusOf(available, target),
		target,
		payment: null,
		history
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
	const categoryIndex = new Map<C, number>();
	const cardAccountIndex = new Map<A, number>();
	const cardPaymentCatIdx: number[] = [];
	for (const c of categories) {
		if (c.kind === 'readyToAssign') {
			readyToAssignIds.add(c.id);
			continue;
		}
		const catIdx = categoryIndex.size;
		categoryIndex.set(c.id, catIdx);
		if (c.kind === 'creditCardPayment' && c.accountId !== undefined) {
			cardAccountIndex.set(c.accountId, cardPaymentCatIdx.length);
			cardPaymentCatIdx.push(catIdx);
		}
		let list = byGroup.get(c.groupId);
		if (list === undefined) {
			list = [];
			byGroup.set(c.groupId, list);
		}
		list.push(c);
	}
	for (const list of byGroup.values()) list.sort(byPosition);
	return { byGroup, readyToAssignIds, categoryIndex, cardAccountIndex, cardPaymentCatIdx };
}

function buildPaymentBudget<C extends string, G extends string, A extends string>(
	accountId: A,
	available: number,
	indexed: IndexedBudget<C, A>,
	normalInTableOrder: readonly BudgetInput<C, G, A>['categories'][number][],
	shortOf: Float64Array
): PaymentBudget<C, A> {
	const ccIdx = indexed.cardAccountIndex.get(accountId);
	const balance = ccIdx === undefined ? 0 : (indexed.cardBalance[ccIdx] ?? 0);
	const waitingOn: PaymentBudget<C, A>['waitingOn'] = [];
	if (ccIdx !== undefined) {
		const rowBase = ccIdx * indexed.catCount;
		for (const c of normalInTableOrder) {
			const catIdx = indexed.categoryIndex.get(c.id);
			if (catIdx === undefined) continue;
			const short = shortOf[catIdx] ?? 0;
			if (short <= 0) continue;
			const amount = Math.min(short, indexed.cardSpent[rowBase + catIdx] ?? 0);
			if (amount <= 0) continue;
			shortOf[catIdx] = short - amount;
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
	let due = row;
	if (meta.dueMonth !== month) {
		const dueSums = indexed.sumsByMonth.get(meta.dueMonth);
		if (dueSums === undefined) return undefined;
		due = buildCategoryRow(c, dueSums, indexed, meta.dueMonth, false);
	}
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
	monthSums: MonthSums
): Float64Array {
	const shortOf = new Float64Array(indexed.catCount);
	for (const c of normalInTableOrder) {
		const catIdx = indexed.categoryIndex.get(c.id);
		if (catIdx === undefined) continue;
		const available =
			(indexed.baseAvailable[catIdx] ?? 0) +
			(monthSums.throughAssigned[catIdx] ?? 0) +
			(monthSums.throughActivity[catIdx] ?? 0);
		if (available < 0) shortOf[catIdx] = -available;
	}
	return shortOf;
}

function populateGroup<C extends string, G extends string, A extends string>(
	group: BudgetInput<C, G, A>['groups'][number],
	members: readonly BudgetInput<C, G, A>['categories'][number][],
	context: {
		month: string;
		monthSums: MonthSums;
		indexed: IndexedBudget<C, A>;
		upcomingMeta: ReadonlyMap<C, UpcomingMeta>;
		normalInTableOrder: readonly BudgetInput<C, G, A>['categories'][number][];
		shortOf: Float64Array;
		hidden: CategoryBudget<C, A>[];
		upcoming: Budget<C, G, A>['upcoming'];
		overspent: Budget<C, G, A>['overspent'];
	}
): GroupBudget<C, G, A> | undefined {
	const shownAndHidden: CategoryBudget<C, A>[] = [];
	const shown: CategoryBudget<C, A>[] = [];
	for (const c of members) {
		const row = buildCategoryRow(c, context.monthSums, context.indexed, context.month, true);
		if (c.kind === 'creditCardPayment' && c.accountId !== undefined) {
			row.payment = buildPaymentBudget(
				c.accountId,
				row.available,
				context.indexed,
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
	const { byGroup, readyToAssignIds, categoryIndex, cardAccountIndex, cardPaymentCatIdx } =
		groupCategories(input.categories);
	const { upcomingMeta, viewedMonths } = collectUpcomingMeta(input);
	const indexed = indexBudgetInputs(
		input,
		viewedMonths,
		categoryIndex,
		cardAccountIndex,
		cardPaymentCatIdx,
		readyToAssignIds
	);
	const { monthSums } = indexed;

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
	assigned: number,
	allowOverspent = false
): CategoryBudget<C, A> | undefined {
	const delta = assigned - row.assigned;
	const available = row.available + delta;
	if (!Number.isSafeInteger(assigned) || !Number.isSafeInteger(available)) return undefined;
	const definition = row.target?.definition;
	const target =
		definition === undefined
			? null
			: progressOf(definition, month, { priorAvailable: row.priorAvailable, assigned });
	if (row.payment !== null) {
		if (!allowOverspent || (row.payment.uncovered === 0 && delta < 0)) return undefined;
		const uncovered = Math.max(0, row.payment.uncovered - delta);
		return {
			...row,
			assigned,
			available,
			target,
			status: statusOf(available, target),
			payment: { ...row.payment, uncovered }
		};
	}
	if (!allowOverspent && available < 0) return undefined;
	return {
		...row,
		assigned,
		available,
		target,
		status: statusOf(available, target),
		history: { ...row.history, overfunded: overfundedOf(available, assigned, target, false) }
	};
}

function waitingOnCategoryIds<C extends string, G extends string, A extends string>(
	view: Budget<C, G, A>
): Set<C> {
	const waiting = new Set<C>();
	for (const group of view.groups) {
		for (const c of group.categories) {
			for (const item of c.payment?.waitingOn ?? []) waiting.add(item.id);
		}
	}
	for (const c of view.hidden) {
		for (const item of c.payment?.waitingOn ?? []) waiting.add(item.id);
	}
	return waiting;
}

function rowsById<C extends string, G extends string, A extends string>(
	view: Budget<C, G, A>,
	includeCardPayments: boolean
): Map<C, CategoryBudget<C, A>> {
	const byId = new Map<C, CategoryBudget<C, A>>();
	for (const group of view.groups) {
		if (!includeCardPayments && group.kind !== 'normal') continue;
		for (const c of group.categories) byId.set(c.id, c);
	}
	return byId;
}

function hasUnprojectableUpcoming<C extends string, G extends string, A extends string>(
	view: Budget<C, G, A>,
	updatedById: ReadonlyMap<C, CategoryBudget<C, A>>
): boolean {
	for (const item of view.upcoming) {
		if (!updatedById.has(item.id) || item.overdue === true) continue;
		if (monthOf(item.dueDate) !== view.month) return true;
	}
	return false;
}

function projectUpcomingItem<C extends string, G extends string, A extends string>(
	item: Budget<C, G, A>['upcoming'][number],
	next: CategoryBudget<C, A> | undefined,
	month: string
): Budget<C, G, A>['upcoming'][number] | null {
	if (next === undefined) return item;
	if (item.overdue === true) {
		return next.target?.needed === 0 ? null : { ...item, funded: false };
	}
	if (monthOf(item.dueDate) === month) {
		return { ...item, funded: next.available >= 0 && next.target?.needed === 0 };
	}
	return item;
}

function projectGroupsForBatch<C extends string, G extends string, A extends string>(
	groups: readonly GroupBudget<C, G, A>[],
	updatedById: ReadonlyMap<C, CategoryBudget<C, A>>
): { groups: GroupBudget<C, G, A>[]; totalDelta: number } | undefined {
	let totalDelta = 0;
	const nextGroups: GroupBudget<C, G, A>[] = [];
	for (const group of groups) {
		let groupDelta = 0;
		let changed = false;
		const categories: CategoryBudget<C, A>[] = [];
		for (const row of group.categories) {
			const next = updatedById.get(row.id);
			if (next === undefined) {
				categories.push(row);
				continue;
			}
			changed = true;
			groupDelta += next.assigned - row.assigned;
			categories.push(next);
		}
		if (!changed) {
			nextGroups.push(group);
			continue;
		}
		const assigned = group.assigned + groupDelta;
		const available = group.available + groupDelta;
		if (!Number.isSafeInteger(assigned) || !Number.isSafeInteger(available)) return undefined;
		totalDelta += groupDelta;
		nextGroups.push({ ...group, assigned, available, categories });
	}
	return { groups: nextGroups, totalDelta };
}

function hasCardPayments<C extends string, G extends string, A extends string>(
	view: Budget<C, G, A>
): boolean {
	return (
		view.groups.some((group) => group.kind === 'creditCardPayments') ||
		view.hidden.some((category) => category.payment !== null)
	);
}

function createsUnprojectableObligation<C extends string, A extends string>(
	row: CategoryBudget<C, A>,
	next: CategoryBudget<C, A>,
	today: string,
	hasCards: boolean
): boolean {
	if (next.assigned >= row.assigned) return false;
	if (hasCards && row.available >= 0 && next.available < 0) return true;
	const target = row.target;
	return (
		target?.needed === 0 &&
		target.dueDate !== null &&
		target.dueDate < today &&
		(next.target?.needed ?? 0) > 0
	);
}

function collectUpdatedRows<C extends string, G extends string, A extends string>(
	budget: Budget<C, G, A>,
	today: string,
	changes: readonly { categoryId: C; amount: number }[],
	allowOverspent: boolean
): Map<C, CategoryBudget<C, A>> | undefined {
	const rows = rowsById(budget, allowOverspent);
	const waiting = waitingOnCategoryIds(budget);
	const hasCards = hasCardPayments(budget);
	const updatedById = new Map<C, CategoryBudget<C, A>>();
	for (const { categoryId, amount } of changes) {
		if (updatedById.has(categoryId)) return undefined;
		const row = rows.get(categoryId);
		if (row === undefined || (waiting.has(categoryId) && amount < row.assigned)) return undefined;
		const next = projectedCategory(row, budget.month, amount, allowOverspent);
		if (next === undefined || createsUnprojectableObligation(row, next, today, hasCards)) {
			return undefined;
		}
		updatedById.set(categoryId, next);
	}
	return hasUnprojectableUpcoming(budget, updatedById) ? undefined : updatedById;
}

function projectUpcomingForBatch<C extends string, G extends string, A extends string>(
	items: Budget<C, G, A>['upcoming'],
	updatedById: ReadonlyMap<C, CategoryBudget<C, A>>,
	month: string
): Budget<C, G, A>['upcoming'] {
	const upcoming: Budget<C, G, A>['upcoming'] = [];
	for (const item of items) {
		const nextItem = projectUpcomingItem(item, updatedById.get(item.id), month);
		if (nextItem !== null) upcoming.push(nextItem);
	}
	return upcoming;
}

function projectOverspentForBatch<C extends string, G extends string, A extends string>(
	budget: Budget<C, G, A>,
	groups: readonly GroupBudget<C, G, A>[],
	updatedById: ReadonlyMap<C, CategoryBudget<C, A>>,
	allowOverspent: boolean
): Budget<C, G, A>['overspent'] {
	if (!allowOverspent) return budget.overspent.filter((item) => !updatedById.has(item.id));
	const overspent: Budget<C, G, A>['overspent'] = [];
	for (const group of groups) {
		for (const c of group.categories) {
			if (c.available < 0) overspent.push({ id: c.id, name: c.name, available: c.available });
		}
	}
	const seen = new Set(overspent.map((item) => item.id));
	for (const item of budget.overspent) {
		if (!seen.has(item.id) && !updatedById.has(item.id)) overspent.push(item);
	}
	return overspent;
}

function cardPayments<C extends string, G extends string, A extends string>(
	budget: Budget<C, G, A>
): CategoryBudget<C, A>[] {
	return [...budget.groups.flatMap((group) => group.categories), ...budget.hidden].filter(
		(row) => row.payment !== null
	);
}

function projectWaitingCards<C extends string, G extends string, A extends string>(
	budget: Budget<C, G, A>,
	updatedById: ReadonlyMap<C, CategoryBudget<C, A>>
): Budget<C, G, A> | undefined {
	const cards = cardPayments(budget);
	const shortOf = new Map<C, number>();
	for (const [id, row] of updatedById) {
		const waiting = cards.filter((card) => card.payment?.waitingOn.some((item) => item.id === id));
		if (waiting.length === 0) continue;
		const orderUnknown = waiting.length > 1 && waiting.some((card) => budget.hidden.includes(card));
		if (orderUnknown) return undefined;
		shortOf.set(id, Math.max(0, -row.available));
	}
	if (shortOf.size === 0) return budget;
	const project = (row: CategoryBudget<C, A>): CategoryBudget<C, A> => {
		if (row.payment === null) return row;
		const waitingOn: typeof row.payment.waitingOn = [];
		for (const item of row.payment.waitingOn) {
			const short = shortOf.get(item.id);
			const amount = Math.min(short ?? item.amount, item.amount);
			if (short !== undefined) shortOf.set(item.id, short - amount);
			if (amount > 0) waitingOn.push({ ...item, amount });
		}
		return { ...row, payment: { ...row.payment, waitingOn } };
	};
	return {
		...budget,
		groups: budget.groups.map((group) => ({
			...group,
			categories: group.categories.map(project)
		})),
		hidden: budget.hidden.map(project)
	};
}

export function applyAssignedBatch<C extends string, G extends string, A extends string>(
	budget: Budget<C, G, A>,
	today: string,
	changes: readonly { categoryId: C; amount: number }[],
	options?: { allowOverspent?: boolean }
): Budget<C, G, A> | undefined {
	if (budget.month !== monthOf(today) || !budget.firstMonth || budget.month < budget.firstMonth)
		return;
	if (changes.length === 0) return budget;
	const allowOverspent = options?.allowOverspent === true;
	const updatedById = collectUpdatedRows(budget, today, changes, allowOverspent);
	if (updatedById === undefined) return undefined;
	const projected = projectGroupsForBatch(budget.groups, updatedById);
	if (projected === undefined) return undefined;
	const ready = budget.readyToAssign.amount - projected.totalDelta;
	const assignedThisMonth = budget.readyToAssign.breakdown.assignedThisMonth + projected.totalDelta;
	if (!Number.isSafeInteger(ready) || !Number.isSafeInteger(assignedThisMonth)) return undefined;
	const next: Budget<C, G, A> = {
		...budget,
		groups: projected.groups,
		readyToAssign: {
			...budget.readyToAssign,
			amount: ready,
			breakdown: { ...budget.readyToAssign.breakdown, assignedThisMonth }
		},
		overspent: projectOverspentForBatch(budget, projected.groups, updatedById, allowOverspent),
		upcoming: projectUpcomingForBatch(budget.upcoming, updatedById, budget.month)
	};
	return projectWaitingCards(next, updatedById);
}

function targetAmountForChange<C extends string, A extends string>(
	row: CategoryBudget<C, A>,
	change: Exclude<BudgetChange<C>, { kind: 'moveMoney' }>
): number {
	switch (change.kind) {
		case 'setAssigned':
			return change.amount;
		case 'cover':
			return row.assigned + Math.max(0, -row.available);
		case 'assignNeeded':
			return row.assigned + neededOf(row);
	}
}

export function applyAssignedDelta<C extends string, G extends string, A extends string>(
	view: Budget<C, G, A>,
	today: string,
	change: BudgetChange<C>
): Budget<C, G, A> | undefined {
	if (view.month !== monthOf(today) || !view.firstMonth || view.month < view.firstMonth) return;
	if (change.kind === 'moveMoney') {
		const { fromCategoryId, toCategoryId, amount } = change;
		if (fromCategoryId === toCategoryId || amount <= 0) return undefined;
		const rows = rowsById(view, true);
		const fromRow = rows.get(fromCategoryId);
		const toRow = rows.get(toCategoryId);
		if (fromRow === undefined || toRow === undefined) return undefined;
		return applyAssignedBatch(
			view,
			today,
			[
				{ categoryId: fromCategoryId, amount: fromRow.assigned - amount },
				{ categoryId: toCategoryId, amount: toRow.assigned + amount }
			],
			{ allowOverspent: true }
		);
	}
	const row = rowsById(view, false).get(change.categoryId);
	if (row === undefined) return undefined;
	return applyAssignedBatch(view, today, [
		{ categoryId: change.categoryId, amount: targetAmountForChange(row, change) }
	]);
}
