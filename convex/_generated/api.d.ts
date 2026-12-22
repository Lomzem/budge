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
import type * as accounts_functions from "../accounts/functions.js";
import type * as accounts_model from "../accounts/model.js";
import type * as accounts_reconciliation from "../accounts/reconciliation.js";
import type * as agent_budget from "../agent/budget.js";
import type * as agent_categories from "../agent/categories.js";
import type * as agent_functions from "../agent/functions.js";
import type * as agent_http from "../agent/http.js";
import type * as agent_key from "../agent/key.js";
import type * as agent_parsers from "../agent/parsers.js";
import type * as agent_proposals from "../agent/proposals.js";
import type * as agent_wire from "../agent/wire.js";
import type * as auth_functions from "../auth/functions.js";
import type * as bank_connections from "../bank/connections.js";
import type * as bank_functions from "../bank/functions.js";
import type * as bank_heldAccounts from "../bank/heldAccounts.js";
import type * as bank_http from "../bank/http.js";
import type * as bank_plaidClient from "../bank/plaidClient.js";
import type * as bank_plaidWebhook from "../bank/plaidWebhook.js";
import type * as bank_service from "../bank/service.js";
import type * as bank_sync from "../bank/sync.js";
import type * as bank_syncFailure from "../bank/syncFailure.js";
import type * as bank_tokenCipher from "../bank/tokenCipher.js";
import type * as budget_functions from "../budget/functions.js";
import type * as budget_model from "../budget/model.js";
import type * as categories_functions from "../categories/functions.js";
import type * as categories_model from "../categories/model.js";
import type * as crons from "../crons.js";
import type * as cutover_functions from "../cutover/functions.js";
import type * as cutover_laterCutover from "../cutover/laterCutover.js";
import type * as cutover_model from "../cutover/model.js";
import type * as export_functions from "../export/functions.js";
import type * as http from "../http.js";
import type * as imports_bankChanges from "../imports/bankChanges.js";
import type * as imports_functions from "../imports/functions.js";
import type * as imports_model from "../imports/model.js";
import type * as maintenance_migrations from "../maintenance/migrations.js";
import type * as maintenance_seed from "../maintenance/seed.js";
import type * as maintenance_seedBankSync from "../maintenance/seedBankSync.js";
import type * as payees_functions from "../payees/functions.js";
import type * as payees_model from "../payees/model.js";
import type * as seed from "../seed.js";
import type * as shared_db from "../shared/db.js";
import type * as shared_errors from "../shared/errors.js";
import type * as shared_input from "../shared/input.js";
import type * as shared_owner from "../shared/owner.js";
import type * as shared_validators from "../shared/validators.js";
import type * as transactions_functions from "../transactions/functions.js";
import type * as transactions_ledger from "../transactions/ledger.js";
import type * as transactions_rows from "../transactions/rows.js";
import type * as transactions_totals from "../transactions/totals.js";

/**
 * A utility for referencing Convex functions in your app's API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
declare const fullApi: ApiFromModules<{
  "accounts/functions": typeof accounts_functions;
  "accounts/model": typeof accounts_model;
  "accounts/reconciliation": typeof accounts_reconciliation;
  "agent/budget": typeof agent_budget;
  "agent/categories": typeof agent_categories;
  "agent/functions": typeof agent_functions;
  "agent/http": typeof agent_http;
  "agent/key": typeof agent_key;
  "agent/parsers": typeof agent_parsers;
  "agent/proposals": typeof agent_proposals;
  "agent/wire": typeof agent_wire;
  "auth/functions": typeof auth_functions;
  "bank/connections": typeof bank_connections;
  "bank/functions": typeof bank_functions;
  "bank/heldAccounts": typeof bank_heldAccounts;
  "bank/http": typeof bank_http;
  "bank/plaidClient": typeof bank_plaidClient;
  "bank/plaidWebhook": typeof bank_plaidWebhook;
  "bank/service": typeof bank_service;
  "bank/sync": typeof bank_sync;
  "bank/syncFailure": typeof bank_syncFailure;
  "bank/tokenCipher": typeof bank_tokenCipher;
  "budget/functions": typeof budget_functions;
  "budget/model": typeof budget_model;
  "categories/functions": typeof categories_functions;
  "categories/model": typeof categories_model;
  crons: typeof crons;
  "cutover/functions": typeof cutover_functions;
  "cutover/laterCutover": typeof cutover_laterCutover;
  "cutover/model": typeof cutover_model;
  "export/functions": typeof export_functions;
  http: typeof http;
  "imports/bankChanges": typeof imports_bankChanges;
  "imports/functions": typeof imports_functions;
  "imports/model": typeof imports_model;
  "maintenance/migrations": typeof maintenance_migrations;
  "maintenance/seed": typeof maintenance_seed;
  "maintenance/seedBankSync": typeof maintenance_seedBankSync;
  "payees/functions": typeof payees_functions;
  "payees/model": typeof payees_model;
  seed: typeof seed;
  "shared/db": typeof shared_db;
  "shared/errors": typeof shared_errors;
  "shared/input": typeof shared_input;
  "shared/owner": typeof shared_owner;
  "shared/validators": typeof shared_validators;
  "transactions/functions": typeof transactions_functions;
  "transactions/ledger": typeof transactions_ledger;
  "transactions/rows": typeof transactions_rows;
  "transactions/totals": typeof transactions_totals;
}>;
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;
