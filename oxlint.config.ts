import { defineConfig } from 'oxlint';
import { BUDGET_MUTATION_OWNER } from './scripts/lint/policy.ts';
import typed from './scripts/lint/typed-rules.json' with { type: 'json' };
const sharedOwners = [
	'convex/maintenance/migrations.ts',
	'convex/maintenance/seed.ts',
	'convex/**/*.test.ts',
	'convex/test.helper.ts'
];
const transactionOwners = ['convex/transactions/ledger.ts', 'convex/transactions/totals.ts'];
const assignmentOwners = ['convex/budget/model.ts'];
const transactionTables = ['transactions', 'transactionSplits', 'imports', 'monthlyTotals'];
const assignmentTables = ['assignments'];
export default defineConfig({
	categories: { correctness: 'off' },
	plugins: ['typescript'],
	jsPlugins: ['./scripts/lint/oxlint-plugin.mjs'],
	ignorePatterns: [
		'.svelte-kit/**',
		'build/**',
		'.vercel/**',
		'convex/_generated/**',
		'test-results/**',
		'playwright-report/**'
	],
	rules: {
		...{
			'for-direction': 'error',
			'no-async-promise-executor': 'error',
			'no-case-declarations': 'error',
			'no-compare-neg-zero': 'error',
			'no-cond-assign': ['error', 'except-parens'],
			'no-constant-binary-expression': [
				'error',
				{
					checkRelationalComparisons: false
				}
			],
			'no-constant-condition': [
				'error',
				{
					checkLoops: 'allExceptWhileTrue'
				}
			],
			'no-control-regex': 'error',
			'no-debugger': 'error',
			'no-delete-var': 'error',
			'no-dupe-else-if': 'error',
			'no-duplicate-case': 'error',
			'no-empty': [
				'error',
				{
					allowEmptyCatch: false
				}
			],
			'no-empty-character-class': 'error',
			'no-empty-pattern': [
				'error',
				{
					allowObjectPatternsAsParameters: false
				}
			],
			'no-empty-static-block': 'error',
			'no-ex-assign': 'error',
			'no-extra-boolean-cast': ['error', {}],
			'no-fallthrough': [
				'error',
				{
					allowEmptyCase: false,
					reportUnusedFallthroughComment: false
				}
			],
			'no-global-assign': [
				'error',
				{
					exceptions: []
				}
			],
			'no-invalid-regexp': ['error', {}],
			'no-irregular-whitespace': [
				'error',
				{
					skipComments: false,
					skipJSXText: false,
					skipRegExps: false,
					skipStrings: true,
					skipTemplates: false
				}
			],
			'no-loss-of-precision': 'error',
			'no-misleading-character-class': [
				'error',
				{
					allowEscape: false
				}
			],
			'no-nonoctal-decimal-escape': 'error',
			'no-prototype-builtins': 'error',
			'no-regex-spaces': 'error',
			'no-self-assign': [
				'error',
				{
					props: true
				}
			],
			'no-shadow-restricted-names': [
				'error',
				{
					reportGlobalThis: true
				}
			],
			'no-sparse-arrays': 'error',
			'no-unassigned-vars': 'error',
			'no-unsafe-finally': 'error',
			'no-unsafe-optional-chaining': [
				'error',
				{
					disallowArithmeticOperators: false
				}
			],
			'no-unused-labels': 'error',
			'no-unused-private-class-members': 'error',
			'no-useless-assignment': 'error',
			'no-useless-backreference': 'error',
			'no-useless-catch': 'error',
			'no-useless-escape': [
				'error',
				{
					allowRegexCharacters: []
				}
			],
			'preserve-caught-error': [
				'error',
				{
					requireCatchParameter: false
				}
			],
			'require-yield': 'error',
			'use-isnan': [
				'error',
				{
					enforceForIndexOf: false,
					enforceForSwitchCase: true
				}
			],
			'valid-typeof': [
				'error',
				{
					requireStringLiterals: false
				}
			],
			'typescript/ban-ts-comment': [
				'error',
				{
					minimumDescriptionLength: 10
				}
			],
			'typescript/no-array-constructor': 'error',
			'typescript/no-duplicate-enum-values': 'error',
			'typescript/no-dynamic-delete': 'error',
			'typescript/no-empty-object-type': 'error',
			'typescript/no-explicit-any': 'error',
			'typescript/no-extra-non-null-assertion': 'error',
			'typescript/no-extraneous-class': 'error',
			'typescript/no-invalid-void-type': 'error',
			'typescript/no-misused-new': 'error',
			'typescript/no-namespace': 'error',
			'typescript/no-non-null-asserted-nullish-coalescing': 'error',
			'typescript/no-non-null-asserted-optional-chain': 'error',
			'typescript/no-non-null-assertion': 'error',
			'typescript/no-require-imports': 'error',
			'typescript/no-this-alias': 'error',
			'typescript/no-unnecessary-type-constraint': 'error',
			'typescript/no-unsafe-declaration-merging': 'error',
			'typescript/no-unsafe-function-type': 'error',
			'typescript/no-unused-expressions': [
				'error',
				{
					allowShortCircuit: false,
					allowTaggedTemplates: false,
					allowTernary: false
				}
			],
			'typescript/no-unused-vars': 'error',
			'typescript/no-useless-constructor': 'error',
			'typescript/no-wrapper-object-types': 'error',
			'typescript/prefer-as-const': 'error',
			'typescript/prefer-literal-enum-member': 'error',
			'typescript/prefer-namespace-keyword': 'error',
			'typescript/triple-slash-reference': 'error',
			'typescript/unified-signatures': 'error',
			'typescript/adjacent-overload-signatures': 'error',
			'typescript/array-type': 'error',
			'typescript/ban-tslint-comment': 'error',
			'typescript/class-literal-property-style': 'error',
			'typescript/consistent-generic-constructors': 'error',
			'typescript/consistent-indexed-object-style': 'error',
			'typescript/consistent-type-assertions': 'error',
			'typescript/consistent-type-definitions': 'error',
			'typescript/no-confusing-non-null-assertion': 'error',
			'typescript/no-empty-function': [
				'error',
				{
					allow: []
				}
			],
			'typescript/no-inferrable-types': 'error',
			'typescript/prefer-for-of': 'error',
			'typescript/prefer-function-type': 'error',
			'max-depth': ['error', 3],
			complexity: ['error', 15],
			'no-nested-ternary': 'error',
			'max-nested-callbacks': ['error', 3]
		},
		'local/no-comments': 'error',
		'local/no-try-catch': 'error',
		'local/no-svelte-effect': 'error',
		'no-restricted-imports': [
			'error',
			{
				paths: [
					{
						name: 'svelte/legacy',
						importNames: ['run'],
						message: 'It is $effect.pre under another name.'
					}
				]
			}
		]
	},
	overrides: [
		{ files: ['**/*.svelte'], rules: { 'no-inner-declarations': 'error' } },
		{
			files: ['**/*.{js,mjs,svelte}'],
			rules: {
				'constructor-super': 'error',
				'getter-return': [
					'error',
					{
						allowImplicit: false
					}
				],
				'no-class-assign': 'error',
				'no-const-assign': 'error',
				'no-dupe-class-members': 'error',
				'no-dupe-keys': 'error',
				'no-func-assign': 'error',
				'no-import-assign': 'error',
				'no-new-native-nonconstructor': 'error',
				'no-obj-calls': 'error',
				'no-redeclare': [
					'error',
					{
						builtinGlobals: true
					}
				],
				'no-setter-return': 'error',
				'no-this-before-super': 'error',
				'no-unreachable': 'error',
				'no-unsafe-negation': [
					'error',
					{
						enforceForOrderingRelations: false
					}
				],
				'no-with': 'error'
			}
		},
		{
			files: ['**/*.{ts,svelte}'],
			rules: {
				...typed,
				...{
					'no-var': 'error',
					'prefer-const': [
						'error',
						{
							destructuring: 'any',
							ignoreReadBeforeAssign: false
						}
					],
					'prefer-rest-params': 'error',
					'prefer-spread': 'error'
				}
			}
		},
		{
			files: ['convex/**', 'src/**'],
			rules: {
				'local/result-errors': 'error',
				'local/no-effect-defects': [
					'error',
					{
						allow: [
							{
								file: 'convex/bank/plaidClient.ts',
								className: 'PlaidClient',
								method: 'layerTest',
								reason: 'Unexpected fake calls violate the test contract.'
							}
						]
					}
				]
			}
		},
		{
			files: ['convex/**/*.ts'],
			rules: {
				'local/no-old-registered-function-syntax': 'error',
				'local/require-args-validator': 'error',
				'local/explicit-table-ids': 'error',
				'local/no-filter-in-query': 'warn',
				'local/no-top-of-hour-crons': 'warn',
				'local/no-schema-import-cycle': 'error',
				'local/no-duplicate-indexes': 'error',
				'local/no-process-env': 'error',
				'local/no-convex-reexports': 'error'
			}
		},
		{
			files: ['convex/shared/**', 'convex/schema.ts', 'src/lib/shared/domain/errorCodes.ts'],
			rules: {
				'no-restricted-imports': [
					'error',
					{
						patterns: [
							{
								group: ['effect', 'effect/*', '@effect/*'],
								message:
									'Most Convex functions load convex/shared, so Effect here slows each call. Import it in the feature that runs it, as convex/bank/service.ts does.'
							},
							{
								group: ['**/domain/errors', '**/agent/parsers', '**/bank/plaidWebhook'],
								allowTypeImports: true,
								message:
									'This module loads Effect, which slows each call to most Convex functions. Take constants from src/lib/shared/domain/errorCodes.ts and validators from convex/shared/validators.ts.'
							}
						]
					}
				]
			}
		},
		{
			files: ['convex/**/*.ts'],
			excludeFiles: [...sharedOwners, ...transactionOwners, ...assignmentOwners],
			rules: {
				'local/owned-writes': ['error', { tables: [...transactionTables, ...assignmentTables] }],
				'local/derived-imports': 'error'
			}
		},
		{
			files: assignmentOwners,
			rules: {
				'local/owned-writes': ['error', { tables: transactionTables }],
				'local/derived-imports': 'error'
			}
		},
		{
			files: transactionOwners,
			rules: {
				'local/owned-writes': ['error', { tables: assignmentTables }]
			}
		},
		{
			files: ['src/**'],
			rules: {
				'local/keep-in-url': 'error',
				'local/dialog-attempt': 'error',
				'local/shell-queries': ['error', { owner: 'src/lib/features/shell/shellQueries.svelte.ts' }]
			}
		},
		{
			files: ['src/**/*.{ts,svelte}'],
			excludeFiles: ['src/**/*.test.ts'],
			rules: {
				'local/banned-copy': 'error',
				'local/no-ui-prose': 'error',
				'local/budget-mutation-owner': ['error', BUDGET_MUTATION_OWNER]
			}
		},
		{
			files: ['src/lib/features/*/domain/**', 'src/lib/shared/domain/**'],
			rules: { 'local/domain': 'error' }
		},
		{
			files: ['src/**', 'convex/**', 'scripts/**', 'e2e/**', '*.ts'],
			rules: { 'local/feature-boundaries': 'error' }
		},
		{ files: ['e2e/**/*.ts'], rules: { 'local/e2e-imports': 'error' } }
	]
});
