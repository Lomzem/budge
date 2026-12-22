export interface Fact {
	readonly label: string;
	readonly value: string;
	readonly tone?: 'warning' | 'destructive';
	readonly testId?: string;
}
