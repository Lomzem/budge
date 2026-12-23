import { resolve } from 'node:path';
import ts from 'typescript';

const config = ts.getParsedCommandLineOfConfigFile(
	resolve('convex/tsconfig.json'),
	{},
	{
		...ts.sys,
		onUnRecoverableConfigFileDiagnostic(diagnostic) {
			throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
		}
	}
);
if (!config || config.errors.length) throw new Error('Could not load convex/tsconfig.json');
const program = ts.createProgram(config.fileNames, config.options);
const checker = program.getTypeChecker();
const arity = new Map([
	['get', 1],
	['delete', 1],
	['patch', 2],
	['replace', 2]
]);
function indexedTransactions(receiver: ts.Expression) {
	if (
		!ts.isCallExpression(receiver) ||
		!ts.isPropertyAccessExpression(receiver.expression) ||
		receiver.expression.name.text !== 'order'
	)
		return false;
	const query = receiver.expression.expression;
	return (
		ts.isCallExpression(query) &&
		ts.isIdentifier(query.expression) &&
		query.expression.text === 'narrowestIndex'
	);
}
function paginatedTransactionFilter() {
	const file = program.getSourceFile(resolve('convex/transactions/functions.ts'));
	const owner = file?.statements.find(
		(node): node is ts.FunctionDeclaration =>
			ts.isFunctionDeclaration(node) && node.name?.text === 'filtered'
	);
	const last = owner?.body?.statements.at(-1);
	if (
		!last ||
		!ts.isReturnStatement(last) ||
		!last.expression ||
		!ts.isAwaitExpression(last.expression)
	)
		return;
	const page = last.expression.expression;
	if (
		!ts.isCallExpression(page) ||
		!ts.isPropertyAccessExpression(page.expression) ||
		page.expression.name.text !== 'paginate'
	)
		return;
	const filter = page.expression.expression;
	if (
		ts.isCallExpression(filter) &&
		ts.isPropertyAccessExpression(filter.expression) &&
		filter.expression.name.text === 'filter' &&
		indexedTransactions(filter.expression.expression)
	)
		return filter;
}
const approvedFilter = paginatedTransactionFilter();
function check(node: ts.CallExpression) {
	if (!ts.isPropertyAccessExpression(node.expression)) return;
	const member = node.expression.name;
	const method = member.text;
	if (method !== 'filter' && node.arguments.length !== arity.get(method)) return;
	const signature = checker.getResolvedSignature(node);
	const owner = signature?.declaration?.getSourceFile().fileName;
	if (
		!owner ||
		!/\/convex\/(?:dist\/[^/]+|src)\/server\/(?:database|query)\.(?:d\.)?ts$/.test(owner)
	)
		return;
	const source = node.getSourceFile();
	if (node === approvedFilter) return;
	const location = source.getLineAndCharacterOfPosition(member.getStart());
	const message =
		method === 'filter'
			? 'local/no-filter-in-query Use an index to constrain the query.'
			: 'local/explicit-table-ids Pass the table name before the ID.';
	console.error(
		`${source.fileName}:${String(location.line + 1)}:${String(location.character + 1)} ${message}`
	);
	process.exitCode = 1;
}
function visit(node: ts.Node) {
	if (ts.isCallExpression(node)) check(node);
	ts.forEachChild(node, visit);
}
for (const path of config.fileNames) {
	if (!path.startsWith(resolve('convex') + '/')) continue;
	const file = program.getSourceFile(path);
	if (!file) throw new Error('Missing Convex module: ' + path);
	visit(file);
}
