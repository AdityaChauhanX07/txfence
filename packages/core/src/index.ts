export { CHAIN_IDS } from './types/policy.js'
export type {
  CapLockMode,
  ChainId,
  ContractEntry,
  Policy,
  RecipientEntry,
  TokenAmount,
  TokenEntry,
} from './types/policy.js'
export type { MevProtectionMode, MevProtectionConfig } from './types/mev.js'
export type { Action, SwapAction, TransferAction, ContractCallAction, BoundAction } from './types/action.js'
export type {
  AllowanceGrant,
  BalanceChange,
  MeasuredEffects,
  OwnerEvent,
  SimulationCaveat,
  SimulationCoverageLevel,
  SimulationFailure,
  SimulationProvider,
  SimulationResult,
  TenderlyTrace,
} from './types/simulation.js'
export type {
  DecodedTokenCall,
  PreparedTransaction,
  SignedTransaction,
  Signer,
  TransactionOutcome,
} from './types/transaction.js'
export type {
  ExecutionFailureReason,
  ExecutionResult,
  PolicyEvaluation,
  PolicyRejectionReason,
  SuccessReceipt,
  UnknownOutcomeReason,
} from './types/receipt.js'
export { formatExecutionFailureReason } from './types/receipt.js'
export type { Agent, AgentShutdownResult, AgentHealth } from './types/agent.js'

export { createAgent, NonceChangedError } from './agent/index.js'
export type {
  AdapterContext,
  AdapterMap,
  AgentOptions,
  ChainAdapter,
  PipelineAuditLog,
  PipelineAuditOutcome,
  PrepareResult,
} from './agent/index.js'
export type { DryRunResult, DryRunBlocker } from './agent/dry-run.js'

export { formatAmount, parseAmount, tokenAmount } from './amounts.js'
export { isAddress, sameAddress } from './address.js'

export { evaluate, evaluateDeclared, evaluateNode, policyLeaf, policyAnd, policyOr } from './engine/index.js'
export type { CheckResult, PolicyNode, PolicyLeaf, PolicyAnd, PolicyOr, PolicyNodeEvaluation } from './engine/index.js'

export { createMemoryCapLockProvider } from './caps/index.js'
export type {
  AbsoluteCapConfig,
  AbsoluteCapInspection,
  CapConfig,
  CapInspection,
  CapLockProvider,
  CapLockResult,
  CapWarningEvent,
  HeldCapLock,
  MemoryCapLockProviderOptions,
  RollingWindowConfig,
  RollingWindowInspection,
} from './caps/index.js'

export type { MetadataVerifier, MetadataVerificationResult } from './verification/index.js'
export { createMultiChainAdapter } from './adapters/index.js'
export { describeError, getPolicyRejectionMessage, getSimulationFailureMessage } from './errors/index.js'
export { createMemoryReceiptStore, createFileReceiptStore } from './storage/index.js'
export type { ReceiptStore, ReceiptFilter } from './storage/index.js'

export { createApprovalServer, createMemoryApprovalProvider, createWebhookApprovalProvider } from './approval/index.js'
export type {
  ApprovalDecision,
  ApprovalProvider,
  ApprovalRequest,
  ApprovalServerOptions,
  MemoryApprovalProvider,
  PolicyContext,
  WebhookApprovalOptions,
} from './approval/index.js'

export { diffPolicies, createTestActions } from './diff/index.js'
export type { PolicyDiff, PolicyDiffInput, ActionDiffResult, ActionDiffDirection, ChangedCheck } from './diff/index.js'

export {
  bigintReplacer,
  parseWithBigInt,
  reviveAction,
  reviveEvaluation,
  revivePolicy,
  reviveSimulationResult,
  reviveSuccessReceipt,
  reviveTokenAmount,
  serializeWithBigInt,
} from './serialization/index.js'

export { validateConfig } from './validation/index.js'
export type { ConfigValidationResult, ConfigWarning, ConfigWarningSeverity } from './validation/index.js'
export { noopTelemetry } from './telemetry/index.js'
export type { TelemetryProvider, Span, SpanStatus } from './telemetry/index.js'
export { createCircuitBreaker, wrapAdapterWithCircuitBreaker } from './circuit-breaker/index.js'
export type { CircuitBreaker, CircuitBreakerConfig, CircuitBreakerState } from './circuit-breaker/index.js'

export {
  createCompositeNotificationProvider,
  createConsoleNotificationProvider,
  createWebhookNotificationProvider,
} from './notifications/index.js'
export type {
  ConsoleNotificationOptions,
  NotificationEvent,
  NotificationProvider,
  WebhookNotificationOptions,
} from './notifications/index.js'

export { getPolicyVersionId, createPolicyVersion, createPolicyVersionStore } from './versioning/index.js'
export type { PolicyVersion, PolicyVersionStore } from './versioning/index.js'
export { createMemoryAgentCoordinator, getIntentId, getIntentIdWithNonce } from './coordination/index.js'
export type { AgentCoordinator, AgentCoordinatorConfig, IntentClaimResult } from './coordination/index.js'

export {
  analyzeIntentPosition,
  checkMaxSteps,
  evaluateIntent,
  getActionPositionChanges,
  getDominantToken,
  getExecutionPlan,
  getPoisonedSteps,
  isSingleTokenIntent,
  mergePositionChanges,
  validateIntentGraph,
} from './intent/index.js'
export type {
  Intent,
  IntentEvaluationResult,
  IntentExecutionResult,
  IntentExecutionStatus,
  IntentPolicy,
  IntentPolicyEvaluationResult,
  IntentPositionAnalysis,
  IntentRejectionReason,
  IntentStep,
  PositionChange,
  StepEvaluationResult,
  StepExecutionResult,
  StepPositionSnapshot,
} from './intent/index.js'

export {
  asset,
  BUILT_IN_ASSETS,
  BUILT_IN_PROTOCOLS,
  createRegistry,
  defaultRegistry,
  getAsset,
  getProtocol,
  listAssets,
  listProtocols,
  maxSpend,
  protocol,
  token,
} from './registry/index.js'
export type {
  AssetDefinition,
  ProtocolContract,
  ProtocolContractRole,
  ProtocolDefinition,
  Registry,
} from './registry/index.js'

export { replayAuditLog } from './replay/index.js'
export type {
  ReplayableAuditLog,
  ReplayDirection,
  ReplayEntry,
  ReplayOptions,
  ReplayResult,
} from './replay/index.js'

export { createMemoryEventStore, evaluateTemporalRules } from './temporal/index.js'
export type {
  EventFilter,
  EventStore,
  PipelineEvent,
  PipelineEventOutcome,
  TemporalConsequence,
  TemporalEvaluationResult,
  TemporalPredicate,
  TemporalRule,
  TriggeredRule,
} from './temporal/index.js'
