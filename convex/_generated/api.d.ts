/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";
import type * as accounts from "../accounts.js";
import type * as agent from "../agent.js";
import type * as agentApprovals from "../agentApprovals.js";
import type * as agentBudget from "../agentBudget.js";
import type * as agentCategories from "../agentCategories.js";
import type * as agentProposals from "../agentProposals.js";
import type * as agentTargets from "../agentTargets.js";
import type * as bankConnections from "../bankConnections.js";
import type * as budget from "../budget.js";
import type * as categories from "../categories.js";
import type * as crons from "../crons.js";
import type * as export_ from "../export.js";
import type * as heldAccounts from "../heldAccounts.js";
import type * as http from "../http.js";
import type * as imports from "../imports.js";
import type * as lib_accountKind from "../lib/accountKind.js";
import type * as lib_accounts from "../lib/accounts.js";
import type * as lib_agentBody from "../lib/agentBody.js";
import type * as lib_agentKey from "../lib/agentKey.js";
import type * as lib_agentLimits from "../lib/agentLimits.js";
import type * as lib_agentProposal from "../lib/agentProposal.js";
import type * as lib_agentQuery from "../lib/agentQuery.js";
import type * as lib_agentWire from "../lib/agentWire.js";
import type * as lib_assignMoney from "../lib/assignMoney.js";
import type * as lib_assignOperations from "../lib/assignOperations.js";
import type * as lib_bankChanges from "../lib/bankChanges.js";
import type * as lib_budget from "../lib/budget.js";
import type * as lib_categories from "../lib/categories.js";
import type * as lib_categoryOperations from "../lib/categoryOperations.js";
import type * as lib_imports from "../lib/imports.js";
import type * as lib_input from "../lib/input.js";
import type * as lib_laterCutover from "../lib/laterCutover.js";
import type * as lib_monthlyTotals from "../lib/monthlyTotals.js";
import type * as lib_owner from "../lib/owner.js";
import type * as lib_payees from "../lib/payees.js";
import type * as lib_plaidClient from "../lib/plaidClient.js";
import type * as lib_plaidWebhook from "../lib/plaidWebhook.js";
import type * as lib_publicError from "../lib/publicError.js";
import type * as lib_readLimits from "../lib/readLimits.js";
import type * as lib_runEffect from "../lib/runEffect.js";
import type * as lib_settings from "../lib/settings.js";
import type * as lib_sync from "../lib/sync.js";
import type * as lib_syncFailure from "../lib/syncFailure.js";
import type * as lib_targetChanges from "../lib/targetChanges.js";
import type * as lib_targets from "../lib/targets.js";
import type * as lib_tokenCipher from "../lib/tokenCipher.js";
import type * as lib_transactionRows from "../lib/transactionRows.js";
import type * as lib_transactions from "../lib/transactions.js";
import type * as migrations from "../migrations.js";
import type * as monthlyTotals from "../monthlyTotals.js";
import type * as owner from "../owner.js";
import type * as payees from "../payees.js";
import type * as reconciliation from "../reconciliation.js";
import type * as seed from "../seed.js";
import type * as seedBankSync from "../seedBankSync.js";
import type * as settings from "../settings.js";
import type * as transactions from "../transactions.js";

/**
 * A utility for referencing Convex functions in your app's API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
declare const fullApi: ApiFromModules<{
  accounts: typeof accounts;
  agent: typeof agent;
  agentApprovals: typeof agentApprovals;
  agentBudget: typeof agentBudget;
  agentCategories: typeof agentCategories;
  agentProposals: typeof agentProposals;
  agentTargets: typeof agentTargets;
  bankConnections: typeof bankConnections;
  budget: typeof budget;
  categories: typeof categories;
  crons: typeof crons;
  export: typeof export_;
  heldAccounts: typeof heldAccounts;
  http: typeof http;
  imports: typeof imports;
  "lib/accountKind": typeof lib_accountKind;
  "lib/accounts": typeof lib_accounts;
  "lib/agentBody": typeof lib_agentBody;
  "lib/agentKey": typeof lib_agentKey;
  "lib/agentLimits": typeof lib_agentLimits;
  "lib/agentProposal": typeof lib_agentProposal;
  "lib/agentQuery": typeof lib_agentQuery;
  "lib/agentWire": typeof lib_agentWire;
  "lib/assignMoney": typeof lib_assignMoney;
  "lib/assignOperations": typeof lib_assignOperations;
  "lib/bankChanges": typeof lib_bankChanges;
  "lib/budget": typeof lib_budget;
  "lib/categories": typeof lib_categories;
  "lib/categoryOperations": typeof lib_categoryOperations;
  "lib/imports": typeof lib_imports;
  "lib/input": typeof lib_input;
  "lib/laterCutover": typeof lib_laterCutover;
  "lib/monthlyTotals": typeof lib_monthlyTotals;
  "lib/owner": typeof lib_owner;
  "lib/payees": typeof lib_payees;
  "lib/plaidClient": typeof lib_plaidClient;
  "lib/plaidWebhook": typeof lib_plaidWebhook;
  "lib/publicError": typeof lib_publicError;
  "lib/readLimits": typeof lib_readLimits;
  "lib/runEffect": typeof lib_runEffect;
  "lib/settings": typeof lib_settings;
  "lib/sync": typeof lib_sync;
  "lib/syncFailure": typeof lib_syncFailure;
  "lib/targetChanges": typeof lib_targetChanges;
  "lib/targets": typeof lib_targets;
  "lib/tokenCipher": typeof lib_tokenCipher;
  "lib/transactionRows": typeof lib_transactionRows;
  "lib/transactions": typeof lib_transactions;
  migrations: typeof migrations;
  monthlyTotals: typeof monthlyTotals;
  owner: typeof owner;
  payees: typeof payees;
  reconciliation: typeof reconciliation;
  seed: typeof seed;
  seedBankSync: typeof seedBankSync;
  settings: typeof settings;
  transactions: typeof transactions;
}>;
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;
