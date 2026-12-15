export function lint(
	file: string,
	source: string
): { rule: string; line: number; column: number; message: string }[];
