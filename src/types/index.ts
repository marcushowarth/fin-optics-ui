export type ItemType = 'asset' | 'investment' | 'income' | 'expenditure' | 'liability' | 'event'

export interface ScenarioDefinition {
  name: string
  annualRate: number
}

// A named parent for financial items. Groups nest (see lib/groups.ts for the
// depth cap) and hold any mix of item types. Ids, not names, identify them.
export interface ItemGroup {
  id: string
  name: string
  parentId?: string
}

export interface FinancialItemBase {
  // Stable identity: projection results are keyed by it, so two items may share a name.
  id: string
  type: ItemType
  groupId?: string
  name: string
  description: string
}

export interface AssetItem extends FinancialItemBase {
  type: 'asset'
  start: string
  startValue: number
  annualGrowthRate: number
  saleDate?: string
}

// A holding inside a tranche while importing from a sheet. Not stored on items:
// the tranche investment keeps the sum as its value and the names as its description.
export interface TrancheHolding {
  name: string
  value: number
}

export interface InvestmentItem extends FinancialItemBase {
  type: 'investment'
  start: string
  startValue: number
  annualGrowthRate: number
  contributionStart?: string
  monthlyContribution?: number
  contributionGrowthRate?: number
  contributionEnd?: string
  drawdownStart?: string
  monthlyDrawdown?: number
  drawdownGrowthRate?: number
  // Set by the holdings import: the wrapper (ISA, SIPP) and tranche this
  // investment came from, so a re-import finds it again.
  wrapper?: string
  tranche?: string
}

export interface IncomeItem extends FinancialItemBase {
  type: 'income'
  start: string
  end?: string
  monthlyAmount: number
  annualGrowthRate: number
}

export interface ExpenditureItem extends FinancialItemBase {
  type: 'expenditure'
  start: string
  end?: string
  monthlyAmount: number
  annualGrowthRate: number
}

export interface LiabilityItem extends FinancialItemBase {
  type: 'liability'
  start: string
  balance: number
  annualInterestRate: number
  monthlyRepayment: number
}

// A one-off, dated cash movement. Signed amount: positive = money in, negative
// = money out. No lifecycle — a single flow at `date`.
export interface FinancialEventItem extends FinancialItemBase {
  type: 'event'
  date: string
  amount: number
}

export type FinancialItem =
  | AssetItem
  | InvestmentItem
  | IncomeItem
  | ExpenditureItem
  | LiabilityItem
  | FinancialEventItem

export interface ProjectionRequest {
  from: string
  to: string
  base: string
  startingCash: number
  items: FinancialItem[]
  scenarios: ScenarioDefinition[]
}

export interface SolvencyWarning {
  month: string
  cashPosition: number
}

export interface NominalProjection {
  netWorth: Record<string, number>
  cashPosition: Record<string, number>
  itemPositions: Record<string, Record<string, number>>
  itemFlows: Record<string, Record<string, number>>
  warnings: SolvencyWarning[]
}

export interface RealTermsProjection {
  base: string
  netWorth: Record<string, Record<string, number>>
  cashPosition: Record<string, Record<string, number>>
  itemPositions: Record<string, Record<string, Record<string, number>>>
}

export interface ProjectionResponse {
  nominal: NominalProjection
  realTerms: RealTermsProjection | null
}
