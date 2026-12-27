import { Injectable, Signal, WritableSignal, computed, inject, signal } from '@angular/core';
import { TranslationService } from '../services/translator.service';
import { closestLevel, isReasoningLevel, knownLevels, levelForSwitch, levelNameKey } from './reasoning-levels';

/**
 * Which AI answers: the cloud tiers (Standard / Precision, they consume credits) or one of the
 * account's own agents running a local model (LocalAgent, free). Same values the Delphi, C# and
 * Reportman.Web clients send to the cloud API (AITierType + AIMode).
 */
export type AiTier = 'Standard' | 'Precision' | 'LocalAgent';
export type AiMode = 'Fast' | 'Reasoning';

/** The mode of an assistant whose mode the person never chose (a choice is kept in localStorage). */
export const DEFAULT_AI_MODE: AiMode = 'Reasoning';

/**
 * The designer's assistants: the report copilot, the SQL one (chat, audit and completion of the
 * dataset dialog), the expression one and the schemas one («Analyze with AI» and «Generate with AI»
 * of the local schema screen). Each keeps its own
 * provider and mode, as each Delphi assistant has its own TFRpAISelection; here they are also
 * remembered in the browser.
 */
export type AiScope = 'report' | 'sql' | 'expression' | 'schemas';

/**
 * Where an assistant starts when the person never chose. The schemas one in Precision/Fast (a schema
 * is generated or analyzed in one go, and Precision describes better), kept apart: it never starts
 * from the single choice the page kept before the assistants had their own. The rest in Standard and
 * {@link DEFAULT_AI_MODE}, from that choice when there is one.
 */
export const AI_SCOPE_DEFAULTS: Readonly<Record<AiScope, { provider: string; mode: AiMode; inherits: boolean }>> = {
  report: { provider: 'Standard', mode: DEFAULT_AI_MODE, inherits: true },
  sql: { provider: 'Standard', mode: DEFAULT_AI_MODE, inherits: true },
  expression: { provider: 'Standard', mode: DEFAULT_AI_MODE, inherits: true },
  schemas: { provider: 'Precision', mode: 'Fast', inherits: false },
};

/** An agent-hosted model, from the aiEndpoints part of GET /api/agent/databases. */
export interface AgentAiEndpoint {
  id: number;
  agentSecret: string;
  name: string;
  engine: number;
  agentName: string;
  isOnline: boolean;
  /** The reasoning levels its model takes and the one it uses by itself; missing or null when it only turns on or off, or the Agent does not say. */
  reasoningEfforts?: string[] | null;
  defaultEffort?: string | null;
}

export interface ProviderOption {
  /** 'Standard' | 'Precision' | 'Agent_<id>' */
  value: string;
  label: string;
  icon?: string;
  description?: string;
  agentSecret?: string;
}

/**
 * One assistant's choice, kept in localStorage under its own keys: the provider and, with a cloud one, the mode; with the
 * model of an Agent, one of the reasoning levels that model takes, remembered for each model.
 */
export class AiScopeSelection {
  readonly provider: WritableSignal<string>;
  /** The mode to send: the one chosen with a cloud provider; with an Agent, what its level counts as. */
  readonly mode: Signal<AiMode>;
  /** The levels the Agent's model takes, from less to more; null with a cloud provider. */
  readonly levels: Signal<readonly string[] | null>;
  /** The level to ask the Agent's model for; null with a cloud provider. */
  readonly effort: Signal<string | null>;
  private readonly cloudMode: WritableSignal<AiMode>;
  /** The level chosen for each model ('Agent_<id>'). */
  private readonly savedEfforts: WritableSignal<Record<string, string>>;
  readonly tier: Signal<AiTier>;
  readonly consumesCredits: Signal<boolean>;

  constructor(private readonly scope: AiScope, private readonly endpoints: Signal<AgentAiEndpoint[]>) {
    const defaults = AI_SCOPE_DEFAULTS[scope];
    // The first time an assistant is used it starts from the single choice the page kept before
    // the assistants had their own, so nobody loses what they had picked (not the schemas one).
    const legacy = (key: string) => (defaults.inherits ? read(key) : null);
    this.provider = signal(read(PROVIDER_KEY + '_' + scope) || legacy(PROVIDER_KEY) || defaults.provider);
    // Reasoning unless the person chose: it lays out the report changes it makes (columns that fit,
    // nothing on top of another), which Fast did not, as in the Delphi and .NET designers.
    this.cloudMode = signal(((read(MODE_KEY + '_' + scope) || legacy(MODE_KEY)) as AiMode) || defaults.mode);
    this.savedEfforts = signal(readEfforts(scope));
    this.levels = computed(() => (this.provider().startsWith('Agent_') ? knownLevels(this.endpoint()?.reasoningEfforts) : null));
    this.effort = computed(() => {
      const levels = this.levels();
      if (!levels) return null;
      const saved = this.savedEfforts()[this.provider()];
      return saved ? closestLevel(saved, levels) : this.levelFor(this.cloudMode(), levels);
    });
    this.mode = computed(() => {
      const levels = this.levels();
      if (!levels) return this.cloudMode();
      return isReasoningLevel(this.effort()!, levels) ? 'Reasoning' : 'Fast';
    });
    this.tier = computed(() => providerToTier(this.provider()));
    this.consumesCredits = computed(() => this.tier() !== 'LocalAgent');
  }

  setProvider(value: string): void {
    this.provider.set(value);
    write(PROVIDER_KEY + '_' + this.scope, value);
  }

  /** With a cloud provider, its mode; with an Agent, the level of its model that mode stands for. */
  setMode(value: AiMode): void {
    const levels = this.levels();
    if (levels) {
      this.setEffort(this.levelFor(value, levels));
      return;
    }
    this.cloudMode.set(value);
    write(MODE_KEY + '_' + this.scope, value);
  }

  /** The reasoning level of the Agent's model chosen now; nothing with a cloud provider. */
  setEffort(value: string): void {
    if (!this.levels()) return;
    this.savedEfforts.update((saved) => ({ ...saved, [this.provider()]: value }));
    write(EFFORTS_KEY + '_' + this.scope, JSON.stringify(this.savedEfforts()));
  }

  private levelFor(mode: AiMode, levels: readonly string[]): string {
    return levelForSwitch(mode === 'Reasoning', levels, this.endpoint()?.defaultEffort);
  }

  private endpoint(): AgentAiEndpoint | undefined {
    const p = this.provider();
    return this.endpoints().find((e) => 'Agent_' + e.id === p);
  }

  /** The LocalAgent credentials and reasoning level of this assistant's provider, or nulls for the cloud tiers. */
  agentCredentials(): { agentSecret: string | null; agentAiId: number | null; reasoningEffort: string | null } {
    const p = this.provider();
    if (!p.startsWith('Agent_')) return { agentSecret: null, agentAiId: null, reasoningEffort: null };
    const id = Number(p.substring('Agent_'.length));
    return { agentSecret: this.endpoint()?.agentSecret ?? null, agentAiId: Number.isFinite(id) ? id : null, reasoningEffort: this.effort() };
  }
}

const PROVIDER_KEY = 'rpsrv_ai_provider';
const MODE_KEY = 'rpsrv_ai_mode';
const EFFORTS_KEY = 'rpsrv_ai_efforts';
const SCOPES: AiScope[] = ['report', 'sql', 'expression', 'schemas'];

@Injectable({ providedIn: 'root' })
export class AiConfigService {
  readonly agentEndpoints = signal<AgentAiEndpoint[]>([]);
  private readonly t = inject(TranslationService);

  /** The same list for every assistant: the cloud tiers and the account's online agents. */
  readonly providers = computed<ProviderOption[]>(() => (this.t.changes(), [
    { value: 'Standard', label: 'Standard', description: this.t.t('AiProviderStandardHint') },
    { value: 'Precision', label: 'Precision', description: this.t.t('AiProviderPrecisionHint') },
    ...this.agentEndpoints()
      .filter((e) => e.isOnline)
      .map((e) => ({ value: 'Agent_' + e.id, label: e.name + ' (' + e.agentName + ')', icon: '🤖', agentSecret: e.agentSecret, description: this.t.t('AiProviderAgentHint') })),
  ]));

  /** The modes of the cloud providers. */
  readonly modes = computed<ProviderOption[]>(() => (this.t.changes(), [
    { value: 'Fast', label: this.t.t('AiModeFast') },
    { value: 'Reasoning', label: this.t.t('AiModeReasoning') },
  ]));

  private readonly selections = new Map<AiScope, AiScopeSelection>(
    SCOPES.map((s) => [s, new AiScopeSelection(s, this.agentEndpoints)]),
  );

  /** One assistant's provider and mode (always the same object for a scope). */
  selection(scope: AiScope): AiScopeSelection {
    return this.selections.get(scope)!;
  }

  /** What an assistant's reasoning selector offers: the levels of the Agent's model, or the cloud's modes. */
  reasoningOptions(scope: AiScope): ProviderOption[] {
    const levels = this.selection(scope).levels();
    if (!levels) return this.modes();
    this.t.changes();
    return levels.map((l) => ({ value: l, label: this.t.t(levelNameKey(l, levels)) }));
  }

  setAgentEndpoints(endpoints: AgentAiEndpoint[] | undefined | null): void {
    this.agentEndpoints.set(endpoints ?? []);
    // A remembered agent that is no longer online falls back to the cloud, assistant by assistant.
    for (const sel of this.selections.values()) {
      const p = sel.provider();
      if (p.startsWith('Agent_') && !this.providers().some((o) => o.value === p)) sel.setProvider('Standard');
    }
  }
}

export function providerToTier(p: string): AiTier {
  if (p === 'Precision') return 'Precision';
  if (p.startsWith('Agent_')) return 'LocalAgent';
  return 'Standard';
}

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

function readEfforts(scope: AiScope): Record<string, string> {
  try {
    const saved = JSON.parse(read(EFFORTS_KEY + '_' + scope) ?? '{}');
    return saved && typeof saved === 'object' ? saved : {};
  } catch { return {}; }
}

function write(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* private mode */ }
}
