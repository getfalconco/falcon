import { DEPARTMENTS, type Department, type DepartmentId } from "../../../../../../packages/engine/src/fund/roster.ts";

/**
 * The funds the Office switches between, client side only. Each fund lists its
 * own departments (ids from the engine's roster, in the order shown), so a
 * shadow fund without Macro leaves Macro out of its Office. For now there is
 * one: Falcon Fund with every department in roster order.
 */
export type OfficeFund = { id: string; name: string; departments: readonly DepartmentId[] };

export const FUNDS: readonly OfficeFund[] = [{ id: "falcon", name: "Falcon Fund", departments: DEPARTMENTS.map((d) => d.id) }];

export const DEFAULT_FUND = FUNDS[0]!;

const BY_ID = new Map<DepartmentId, Department>(DEPARTMENTS.map((d) => [d.id, d]));

/** A fund's departments with their roster names, in the fund's order. */
export function fundDepartments(fund: OfficeFund): Department[] {
  return fund.departments.map((id) => BY_ID.get(id)).filter((d): d is Department => d !== undefined);
}
