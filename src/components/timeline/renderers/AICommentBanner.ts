/**
 * AICommentBanner - UI component for AI comment generation suggestions
 *
 * Single Responsibility: Display AI comment generation UI with state management
 * Design: Matches whisper/transcription banner style - simple inline dropdown
 */

import { setIcon } from 'obsidian';
import type { AICli, AICommentType, AICommentProgress, AIOutputLanguage } from '../../../types/ai-comment';
import { COMMENT_TYPE_DISPLAY_NAMES } from '../../../types/ai-comment';
import { AI_CLI_INFO } from '../../../utils/ai-cli';
import type { AIActionType } from '../../../services/WorkersAPIClient';
import {
  BYOK_PROVIDERS,
  fromStoredProviderId,
  isByokStoredProviderId,
  type ByokStoredProviderId,
} from '../../../vendor/byok-ai-core';
import { t } from '../../../i18n';

// ============================================================================
// Types
// ============================================================================

/**
 * The plugin's own AI CLIs and the user's own provider keys (BYOK, run
 * directly), plus Apple's on-device model — which only this vault's
 * `social-archiver` executor runs, so it goes out as a queued job.
 */
export type AIBannerProvider = AICli | 'apple' | ByokStoredProviderId;

/**
 * Comment types Apple Intelligence can run, and the job each one queues. No
 * web access (no fact check), and critique/sentiment/connections/transcript
 * translation exist only in the plugin's direct CLI runner.
 */
export const APPLE_COMMENT_ACTIONS: Partial<Record<AICommentType, AIActionType>> = {
  summary: 'comment.summary',
  glossary: 'comment.glossary',
  reformat: 'comment.reformat',
  custom: 'comment.custom',
};

export function isCommentTypeSupported(provider: AIBannerProvider | null, type: AICommentType): boolean {
  // A provider key cannot read the vault: connections stay CLI-only.
  if (isByokStoredProviderId(provider)) return type !== 'connections';
  return provider !== 'apple' || type in APPLE_COMMENT_ACTIONS;
}

/** English like the rest of the banner; BYOK is named by provider ("OpenAI (my key)"). */
export function providerDisplayName(provider: AIBannerProvider): string {
  if (provider === 'apple') return 'Apple Intelligence';
  if (isByokStoredProviderId(provider)) {
    const { label, userEndpoint } = BYOK_PROVIDERS[fromStoredProviderId(provider)];
    return `${label} (${userEndpoint ? 'my server' : 'my key'})`;
  }
  return AI_CLI_INFO[provider].displayName;
}

export type AICommentBannerState =
  | 'default'
  | 'generating'
  | 'complete'
  | 'authRequired'
  | 'dismissed';

export type AICommentBannerActionId =
  | 'tags.suggest_apply'
  | 'content.translate_variant'
  // Not a CLI run: the card handler opens the place-candidate modal instead
  // (server-side extraction). CLI/language args are ignored for this id.
  | 'places.extract_candidates';

export interface AICommentBannerActionItem {
  id: AICommentBannerActionId;
  label: string;
}

/** Named custom-prompt preset from the user's Prompt Library. */
export interface SavedPromptOption {
  id: string;
  name: string;
  prompt: string;
  isDefault?: boolean;
}

export interface AICommentBannerOptions {
  availableClis: AIBannerProvider[];
  defaultCli: AIBannerProvider;
  defaultType: AICommentType;
  /**
   * Lazily load the user's saved custom prompt presets. Called at most once
   * per banner render, only when the custom type is (or becomes) selected.
   * The banner has no plugin access, so the caller wires this to the API.
   */
  loadSavedPrompts?: () => Promise<readonly SavedPromptOption[]>;
  /** `web`: the user asked this custom run with their own key to search the web. */
  onGenerate: (cli: AIBannerProvider, type: AICommentType, customPrompt?: string, language?: AIOutputLanguage, web?: boolean) => Promise<void>;
  onGenerateMulti?: (clis: AICli[], type: AICommentType, customPrompt?: string, language?: AIOutputLanguage) => Promise<void>;
  onRunAction?: (actionId: AICommentBannerActionId, cli: AIBannerProvider, language?: AIOutputLanguage) => Promise<void>;
  onDecline: () => void;
  isGenerating: boolean;
  progress?: AICommentProgress;
  initialState?: AICommentBannerState;
  actionItems?: AICommentBannerActionItem[];
  /** When false, show only server-backed action items instead of local comment types. */
  commentTypesEnabled?: boolean;
  defaultActionId?: AICommentBannerActionId;
  /** Multi-AI parallel generation mode */
  multiAiEnabled?: boolean;
  /** CLIs to use in multi-AI mode */
  multiAiSelection?: AICli[];
  /** Output language for AI response */
  outputLanguage?: AIOutputLanguage;
  /** Sticky language for the tags action; seeds the select when tags is chosen. */
  tagLanguage?: AIOutputLanguage;
  /**
   * Persist a newly chosen tag language. Invoked when the language select
   * changes while the tags action is selected, or when a tags run fires with
   * an explicitly chosen language. The banner has no plugin access, so the
   * caller wires this to settings persistence.
   */
  onTagLanguageChange?: (language: AIOutputLanguage) => void;
  /** Whether the post has a transcript (enables translate-transcript type) */
  hasTranscript?: boolean;
  /**
   * The name of the model a comment with this key would use when its
   * provider says it cannot search the web, else null. Greys out "Search
   * the web"; the caller wires it to ByokService.
   */
  modelWithoutWebSearch?: (provider: ByokStoredProviderId) => Promise<string | null>;
  /**
   * Resume the generating UI for a run that outlived a card re-render. The
   * run itself is owned by the caller (it survives banner destruction);
   * `startTime` keeps the elapsed timer continuous and `status` restores the
   * last progress message.
   */
  activeRun?: {
    startTime: number;
    status: string;
    actionId?: AICommentBannerActionId | null;
  };
  /**
   * Abort the underlying run. Wired by the caller to the run's own
   * AbortController so cancel works from a resumed banner instance too.
   */
  onCancelRun?: () => void;
}

// Simplified type options (removed redundant keypoints, translation)
const BASE_AVAILABLE_TYPES: AICommentType[] = [
  'summary',
  'factcheck',
  'critique',
  'sentiment',
  'connections',
  'glossary',
  'reformat',
  'custom',
];

function getAvailableTypes(hasTranscript?: boolean): AICommentType[] {
  if (hasTranscript) {
    // Insert translate-transcript before glossary
    const idx = BASE_AVAILABLE_TYPES.indexOf('glossary');
    const types = [...BASE_AVAILABLE_TYPES];
    types.splice(idx, 0, 'translate-transcript');
    return types;
  }
  return BASE_AVAILABLE_TYPES;
}

// ============================================================================
// AICommentBanner Class
// ============================================================================

// Language display names for dropdown (shorter versions for UI)
const LANGUAGE_DISPLAY_NAMES: Record<AIOutputLanguage, string> = {
  auto: 'Auto',
  en: 'English',
  ko: 'Korean',
  ja: 'Japanese',
  zh: 'Chinese',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  pt: 'Portuguese',
  it: 'Italian',
  vi: 'Vietnamese',
  th: 'Thai',
  id: 'Indonesian',
  ru: 'Russian',
  ar: 'Arabic',
  hi: 'Hindi',
};

// Full ordered language list for the inline banner select. 'auto' first, then
// the concrete codes in the same order as AIOutputLanguage.
const BANNER_LANGUAGE_OPTIONS: AIOutputLanguage[] = [
  'auto', 'en', 'ko', 'ja', 'zh', 'es', 'fr', 'de', 'pt', 'it', 'vi', 'th', 'id', 'ru', 'ar', 'hi',
];

export class AICommentBanner {
  private container: HTMLElement | null = null;
  private contentEl: HTMLElement | null = null;
  private state: AICommentBannerState = 'default';
  private selectedCli: AIBannerProvider | null = null;
  private selectedType: AICommentType = 'summary';
  private selectedActionId: AICommentBannerActionId | null = null;
  private selectedLanguage: AIOutputLanguage = 'auto';
  private customPrompt: string = '';
  private customPromptInput: HTMLInputElement | null = null;
  /** "Search the web" for the next custom run with the user's own key; off by default. */
  private customWeb = false;
  /** Per key: the model that cannot search the web, null when it can (or nobody knows); absent until asked. */
  private readonly noWebModels = new Map<ByokStoredProviderId, string | null>();
  /** Brings the rendered "Search the web" option up to date. */
  private syncWebOption: (() => void) | null = null;
  private promptPresetSelect: HTMLSelectElement | null = null;
  private promptPresetsRequested = false;
  private savedPromptOptions: readonly SavedPromptOption[] = [];
  private options: AICommentBannerOptions | null = null;
  private generatingStartTime: number = 0;
  private elapsedTimerInterval: number | null = null;
  private abortController: AbortController | null = null;

  render(container: HTMLElement, options: AICommentBannerOptions): void {
    this.container = container;
    this.options = options;
    this.state = options.initialState || 'default';
    this.selectedCli = options.defaultCli;
    this.selectedType = options.defaultType;
    this.selectedActionId = options.commentTypesEnabled === false && options.actionItems?.length
      ? options.defaultActionId ?? options.actionItems[0]?.id ?? null
      : null;
    // Seed the language select from the sticky tag language when the tags
    // action is the initial selection; otherwise use the shared output language.
    this.selectedLanguage = this.selectedActionId === 'tags.suggest_apply'
      ? (options.tagLanguage || 'auto')
      : (options.outputLanguage || 'auto');

    // Resume a run that survived a card re-render: keep the elapsed timer
    // continuous and restore the action selection for accurate labels.
    if (options.activeRun) {
      this.state = 'generating';
      this.generatingStartTime = options.activeRun.startTime;
      if (options.activeRun.actionId) this.selectedActionId = options.activeRun.actionId;
    }

    if (options.availableClis.length === 0 || this.state === 'dismissed') {
      return;
    }

    const banner = container.createDiv({ cls: 'ai-comment-banner' });
    banner.addClass('sa-flex-between', 'sa-gap-12', 'sa-bg-transparent', 'sa-py-8');
    banner.addClass('acb-banner');

    this.contentEl = banner;
    this.renderCurrentState();
    if (options.activeRun?.status) {
      this.updateStatusMessage?.(options.activeRun.status);
    }
  }

  private renderCurrentState(): void {
    if (!this.contentEl || !this.options) return;
    this.contentEl.empty();

    switch (this.state) {
      case 'default':
        this.renderDefaultState(this.contentEl);
        break;
      case 'generating':
        this.renderGeneratingState(this.contentEl);
        break;
      case 'complete':
        this.renderCompleteState(this.contentEl);
        break;
      case 'authRequired':
        this.renderAuthRequiredState(this.contentEl);
        break;
      case 'dismissed':
        this.contentEl.remove();
        break;
    }
  }

  /**
   * Default state - whisper banner style with dropdowns
   * Format: "Add AI [Summary ▼]? using [Claude ▼]" or "Add AI [Summary ▼]? using Claude, Gemini"
   */
  private renderDefaultState(parent: HTMLElement): void {
    if (!this.options) return;

    // Change parent to column layout for potential second row
    parent.removeClass('sa-flex-between', 'sa-flex-row');
    parent.addClass('sa-flex-col', 'sa-gap-8', 'sa-p-8', 'sa-px-12');

    // Main row container
    const mainRow = parent.createDiv();
    mainRow.addClass('sa-flex-between', 'sa-gap-12');
    mainRow.addClass('acb-main-row');

    // Check if multi-AI mode is enabled
    const isMultiAi = !this.selectedActionId &&
      this.options.multiAiEnabled &&
      this.options.multiAiSelection &&
      this.options.multiAiSelection.length > 1;

    // Left section: "Add AI [Type ▼]?" + CLI info
    const messageSection = mainRow.createDiv();
    messageSection.addClass('sa-flex-row', 'sa-flex-1', 'sa-min-w-0');
    messageSection.addClass('acb-message');

    // "Add " prefix
    const prefix = messageSection.createSpan({ text: 'Add' });
    prefix.addClass('sa-text-base', 'sa-text-normal');
    prefix.addClass('acb-label-prefix');

    // Type dropdown wrapper (inline with text)
    const typeWrapper = messageSection.createDiv();
    typeWrapper.addClass('sa-flex-row', 'sa-clickable');
    typeWrapper.addClass('acb-type-wrapper');

    const typeSelect = this.createMinimalSelect(typeWrapper);

    const commentTypesEnabled = this.options.commentTypesEnabled !== false;
    if (commentTypesEnabled) for (const type of getAvailableTypes(this.options.hasTranscript)) {
      const option = typeSelect.createEl('option', {
        value: `comment:${type}`,
        text: COMMENT_TYPE_DISPLAY_NAMES[type]
      });
      if (!this.selectedActionId && type === this.selectedType) {
        option.selected = true;
      }
    }
    if (this.options.actionItems?.length) {
      const actionParent = commentTypesEnabled
        ? typeSelect.createEl('optgroup', { attr: { label: 'Actions' } })
        : typeSelect;
      for (const action of this.options.actionItems) {
        const option = actionParent.createEl('option', {
          value: `action:${action.id}`,
          text: action.label,
        });
        if (this.selectedActionId === action.id) {
          option.selected = true;
        }
      }
    }

    // Grey out the comment types the selected provider cannot run (Apple
    // Intelligence: fact check and friends) and step off one that just did.
    const syncTypeAvailability = (): void => {
      for (const option of Array.from(typeSelect.options)) {
        const parsed = this.parseTypeSelectValue(option.value);
        option.disabled = parsed.kind === 'comment' && !isCommentTypeSupported(this.selectedCli, parsed.type);
      }
      if (!this.selectedActionId && !isCommentTypeSupported(this.selectedCli, this.selectedType)) {
        this.selectedType = 'summary';
        typeSelect.value = 'comment:summary';
      }
    };
    syncTypeAvailability();

    // Chevron icon for type
    const typeChevron = typeWrapper.createDiv();
    typeChevron.addClass('sa-icon-14', 'sa-text-muted', 'sa-pointer-none');
    setIcon(typeChevron, 'chevron-down');

    // "using" label
    const usingLabel = messageSection.createSpan({ text: 'using' });
    usingLabel.addClass('sa-text-base', 'sa-text-normal');
    usingLabel.addClass('acb-label-using');

    // Adjust width helper
    const adjustWidth = (select: HTMLSelectElement) => {
      const tempSpan = activeWindow.createSpan();
      tempSpan.classList.add('acb-measure-span');
      tempSpan.textContent = select.options[select.selectedIndex]?.text || '';
      activeDocument.body.appendChild(tempSpan);
      select.setCssStyles({ width: `${tempSpan.offsetWidth + 2}px` });
      activeDocument.body.removeChild(tempSpan);
    };

    adjustWidth(typeSelect);

    // Store reference to update custom prompt visibility later
    let customPromptRow: HTMLElement | null = null;
    // Assigned once the language select is created below; used to re-seed the
    // select when switching to/from the tags action (which has its own sticky
    // language) without a full banner re-render.
    let langSelectRef: HTMLSelectElement | null = null;

    typeSelect.addEventListener('change', () => {
      const wasAction = !!this.selectedActionId;
      const wasTagAction = this.selectedActionId === 'tags.suggest_apply';
      const parsedValue = this.parseTypeSelectValue(typeSelect.value);
      if (parsedValue.kind === 'action') {
        this.selectedActionId = parsedValue.id;
      } else {
        this.selectedActionId = null;
        this.selectedType = parsedValue.type;
      }
      adjustWidth(typeSelect);
      // Re-seed the language select when the tags-action membership changes:
      // tags uses its sticky tagLanguage, everything else uses outputLanguage.
      const isTagAction = this.selectedActionId === 'tags.suggest_apply';
      if (isTagAction !== wasTagAction && langSelectRef) {
        this.selectedLanguage = isTagAction
          ? (this.options?.tagLanguage || 'auto')
          : (this.options?.outputLanguage || 'auto');
        langSelectRef.value = this.selectedLanguage;
        adjustWidth(langSelectRef);
      }
      // Update custom prompt row visibility
      if (customPromptRow) {
        if (!this.selectedActionId && this.selectedType === 'custom') {
          customPromptRow.removeClass('sa-hidden');
          this.ensurePromptPresetsLoaded();
          if (this.customPromptInput) {
            this.customPromptInput.focus();
          }
        } else {
          customPromptRow.addClass('sa-hidden');
        }
      }
      this.syncWebOption?.();
      if (wasAction !== !!this.selectedActionId) {
        this.renderCurrentState();
      }
    });

    // Multi-AI mode: show selected AIs as text
    if (isMultiAi && this.options.multiAiSelection) {
      const aiNames = this.options.multiAiSelection
        .map(cli => AI_CLI_INFO[cli].displayName)
        .join(', ');

      const aiList = messageSection.createSpan({ text: aiNames });
      aiList.addClass('sa-text-base', 'sa-text-muted');
    }
    // Single AI mode: show dropdown if multiple CLIs available
    else if (this.options.availableClis.length > 1) {
      const cliWrapper = messageSection.createDiv();
      cliWrapper.addClass('sa-flex-row', 'sa-clickable');
      cliWrapper.addClass('acb-select-wrapper');

      const cliSelect = this.createMinimalSelect(cliWrapper);

      for (const cli of this.options.availableClis) {
        const option = cliSelect.createEl('option', {
          value: cli,
          text: providerDisplayName(cli)
        });
        if (cli === this.selectedCli) {
          option.selected = true;
        }
      }

      const cliChevron = cliWrapper.createDiv();
      cliChevron.addClass('sa-icon-14', 'sa-text-muted', 'sa-pointer-none');
      setIcon(cliChevron, 'chevron-down');

      adjustWidth(cliSelect);

      cliSelect.addEventListener('change', () => {
        this.selectedCli = cliSelect.value as AIBannerProvider;
        adjustWidth(cliSelect);
        syncTypeAvailability();
        adjustWidth(typeSelect);
        this.syncWebOption?.();
      });
    }
    // Single AI mode with only one CLI: show CLI name as text
    else if (this.options.availableClis.length === 1) {
      const singleCli = this.options.availableClis[0];
      if (singleCli) {
        const cliName = messageSection.createSpan({ text: providerDisplayName(singleCli) });
        cliName.addClass('sa-text-base', 'sa-text-muted');
      }
    }

    // "in" label for language
    const inLabel = messageSection.createSpan({ text: 'in' });
    inLabel.addClass('sa-text-base', 'sa-text-normal');
    inLabel.addClass('acb-label-using');

    // Language dropdown
    const langWrapper = messageSection.createDiv();
    langWrapper.addClass('sa-flex-row', 'sa-clickable');
    langWrapper.addClass('acb-select-wrapper');

    const langSelect = this.createMinimalSelect(langWrapper);

    // Add all available languages
    for (const lang of BANNER_LANGUAGE_OPTIONS) {
      const option = langSelect.createEl('option', {
        value: lang,
        text: LANGUAGE_DISPLAY_NAMES[lang]
      });
      if (lang === this.selectedLanguage) {
        option.selected = true;
      }
    }

    const langChevron = langWrapper.createDiv();
    langChevron.addClass('sa-icon-14', 'sa-text-muted', 'sa-pointer-none');
    setIcon(langChevron, 'chevron-down');

    adjustWidth(langSelect);

    langSelectRef = langSelect;

    langSelect.addEventListener('change', () => {
      this.selectedLanguage = langSelect.value as AIOutputLanguage;
      adjustWidth(langSelect);
      // Persist an explicitly chosen language while the tags action is selected
      // so the choice sticks for the next tag run.
      if (this.selectedActionId === 'tags.suggest_apply') {
        this.options?.onTagLanguageChange?.(this.selectedLanguage);
      }
    });

    // "?" suffix at the end
    const suffix = messageSection.createSpan({ text: '?' });
    suffix.addClass('sa-text-base', 'sa-text-normal');
    suffix.addClass('acb-label-suffix');

    // Right section: buttons
    const buttonSection = mainRow.createDiv();
    buttonSection.addClass('sa-flex-row', 'sa-gap-4', 'sa-flex-shrink-0');
    buttonSection.addClass('acb-actions');

    // No button (X)
    const noButton = this.createIconButton(buttonSection, 'x', 'No');
    noButton.addEventListener('click', () => {
      this.state = 'dismissed';
      this.options?.onDecline();
      this.contentEl?.remove();
    });
    noButton.addEventListener('mouseenter', () => {
      noButton.removeClass('sa-text-muted', 'sa-bg-transparent');
      noButton.addClass('sa-text-error', 'sa-bg-hover', 'sa-rounded-4');
    });
    noButton.addEventListener('mouseleave', () => {
      noButton.removeClass('sa-text-error', 'sa-bg-hover', 'sa-rounded-4');
      noButton.addClass('sa-text-muted', 'sa-bg-transparent');
    });

    // Yes button (Check)
    const yesButton = this.createIconButton(buttonSection, 'check', 'Yes');
    yesButton.addClass('sa-text-accent');
    yesButton.addEventListener('click', () => {
      void this.handleGenerate();
    });
    yesButton.addEventListener('mouseenter', () => {
      yesButton.removeClass('sa-bg-transparent');
      yesButton.addClass('sa-bg-hover', 'sa-rounded-4');
    });
    yesButton.addEventListener('mouseleave', () => {
      yesButton.removeClass('sa-bg-hover', 'sa-rounded-4');
      yesButton.addClass('sa-bg-transparent');
    });

    // Custom prompt input row (hidden by default, shown when 'custom' type is selected)
    customPromptRow = parent.createDiv();
    customPromptRow.addClass('sa-flex-row', 'sa-gap-8');
    if (this.selectedActionId || this.selectedType !== 'custom') {
      customPromptRow.addClass('sa-hidden');
    } else {
      this.ensurePromptPresetsLoaded();
    }

    // Saved prompt presets (Prompt Library) — populated lazily on first custom
    // selection; the wrapper stays hidden when the user has no presets.
    const presetWrapper = customPromptRow.createDiv();
    presetWrapper.addClass('sa-flex-row', 'acb-select-wrapper', 'sa-hidden');
    const presetSelect = this.createMinimalSelect(presetWrapper);
    presetSelect.createEl('option', { text: 'Presets', value: '' });
    this.promptPresetSelect = presetSelect;
    presetSelect.addEventListener('change', () => {
      const preset = this.savedPromptOptions.find((p) => p.id === presetSelect.value);
      if (!preset || !this.customPromptInput) return;
      this.customPromptInput.value = preset.prompt;
      this.customPrompt = preset.prompt;
      this.customPromptInput.focus();
    });

    const promptInput = customPromptRow.createEl('input', {
      type: 'text',
      placeholder: 'Enter your custom prompt...',
    });
    promptInput.addClass('sa-flex-1', 'sa-p-6', 'sa-px-10', 'sa-text-base', 'sa-border', 'sa-rounded-4', 'sa-bg-primary', 'sa-text-normal');
    promptInput.addClass('acb-prompt-input');
    promptInput.value = this.customPrompt;
    this.customPromptInput = promptInput;

    // Update custom prompt on input
    promptInput.addEventListener('input', () => {
      this.customPrompt = promptInput.value;
    });

    // Handle Enter key to trigger generation
    promptInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && promptInput.value.trim()) {
        e.preventDefault();
        void this.handleGenerate();
      }
    });

    // Focus styling handled by CSS .acb-prompt-input:focus

    // The user's own key: web access for this one custom run, off by default.
    const webOption = customPromptRow.createEl('label', { cls: 'acb-web-option' });
    const webCheckbox = webOption.createEl('input', { type: 'checkbox' });
    webOption.createSpan({ text: t('byok.web.comment') });
    const webNote = parent.createDiv({ cls: 'acb-web-note' });
    webCheckbox.addEventListener('change', () => {
      this.customWeb = webCheckbox.checked;
      this.syncWebOption?.();
    });
    this.syncWebOption = (): void => {
      const provider = this.customWebProvider();
      if (provider && !this.noWebModels.has(provider)) this.checkWebSearch(provider);
      const noWebModel = provider ? this.noWebModels.get(provider) ?? null : null;
      const reason = noWebModel ? t('byok.web.unsupported', { model: noWebModel }) : '';
      webOption.toggleClass('sa-hidden', !provider);
      webOption.toggleClass('is-disabled', noWebModel !== null);
      webOption.setAttribute('title', reason);
      webCheckbox.disabled = noWebModel !== null;
      webCheckbox.checked = this.customWeb && !noWebModel;
      const note = !provider
        ? ''
        : reason || (this.customWeb ? t('byok.web.cost', { provider: BYOK_PROVIDERS[fromStoredProviderId(provider)].label }) : '');
      webNote.textContent = note;
      webNote.toggleClass('sa-hidden', !note);
    };
    this.syncWebOption();
  }

  /** The user's own key a custom run would use (one engine, custom type), else null: only that run can search the web. */
  private customWebProvider(): ByokStoredProviderId | null {
    const multiAi = this.options?.multiAiEnabled && (this.options.multiAiSelection?.length ?? 0) > 1;
    return !this.selectedActionId && this.selectedType === 'custom' && !multiAi && isByokStoredProviderId(this.selectedCli)
      ? this.selectedCli
      : null;
  }

  /** Asks once per key whether its comment model can search the web; until it says no, the option works. */
  private checkWebSearch(provider: ByokStoredProviderId): void {
    const ask = this.options?.modelWithoutWebSearch;
    if (!ask) return;
    this.noWebModels.set(provider, null);
    ask(provider).then(
      (model) => {
        if (!model) return;
        this.noWebModels.set(provider, model);
        this.syncWebOption?.();
      },
      // No model list to ask: unknown, so the request just tries.
      () => undefined,
    );
  }

  /**
   * Generating state with elapsed time and status message
   */
  private renderGeneratingState(parent: HTMLElement): void {
    if (!this.options || !this.selectedType) return;

    // Reset parent to row layout (default state uses column for custom prompt row)
    parent.removeClass('sa-flex-col');
    parent.addClass('sa-flex-between', 'sa-gap-12', 'sa-p-8', 'sa-px-12');

    // Start timer if not already started
    if (this.generatingStartTime === 0) {
      this.generatingStartTime = Date.now();
    }

    // Message with elapsed time and status
    const message = parent.createSpan({ cls: 'ai-generating-message' });
    message.addClass('sa-text-base', 'sa-text-normal', 'sa-flex-1');

    // Store current status for display - use type-specific message
    const typeMessages: Record<AICommentType, string> = {
      summary: 'Summarizing content',
      factcheck: 'Searching & verifying facts',
      critique: 'Analyzing content',
      keypoints: 'Extracting key points',
      sentiment: 'Analyzing sentiment',
      connections: 'Finding connections',
      translation: 'Translating',
      'translate-transcript': 'Translating transcript',
      glossary: 'Identifying terms & definitions',
      reformat: 'Reformatting content',
      custom: 'Processing',
      chat: 'Chatting',
      research: 'Researching',
    };
    const actionLabel = this.getSelectedActionLabel();
    let currentStatus = actionLabel
      ? `Running ${actionLabel}`
      : typeMessages[this.selectedType] || `Generating ${COMMENT_TYPE_DISPLAY_NAMES[this.selectedType]}`;

    const formatElapsed = (seconds: number): string => {
      const minutes = Math.floor(seconds / 60);
      const secs = seconds % 60;
      return minutes > 0 ? `${minutes}m ${secs}s` : `${secs}s`;
    };

    const updateDisplay = () => {
      const elapsed = Math.floor((Date.now() - this.generatingStartTime) / 1000);
      message.textContent = `${currentStatus}... (${formatElapsed(elapsed)})`;
    };

    // Method to update status from progress callback
    this.updateStatusMessage = (status: string) => {
      if (status && status.trim()) {
        // Remove trailing ellipsis if present
        currentStatus = status.replace(/\.{2,}$/, '').trim();
        updateDisplay();
      }
    };

    // Initial update
    updateDisplay();

    // Clear any existing timer
    if (this.elapsedTimerInterval) {
      window.clearTimeout(this.elapsedTimerInterval);
    }

    // Update every second (self-rescheduling timeout chain)
    const tick = () => {
      updateDisplay();
      if (this.elapsedTimerInterval !== null) {
        this.elapsedTimerInterval = window.setTimeout(tick, 1000);
      }
    };
    this.elapsedTimerInterval = window.setTimeout(tick, 1000);

    // Cancel button
    const cancelBtn = this.createIconButton(parent, 'x', 'Cancel');
    cancelBtn.addEventListener('click', () => this.handleCancel());
    cancelBtn.addEventListener('mouseenter', () => {
      cancelBtn.removeClass('sa-text-muted', 'sa-bg-transparent');
      cancelBtn.addClass('sa-text-error', 'sa-bg-hover', 'sa-rounded-4');
    });
    cancelBtn.addEventListener('mouseleave', () => {
      cancelBtn.removeClass('sa-text-error', 'sa-bg-hover', 'sa-rounded-4');
      cancelBtn.addClass('sa-text-muted', 'sa-bg-transparent');
    });
  }

  /** Callback to update status message during generation */
  private updateStatusMessage: ((status: string) => void) | null = null;

  /**
   * Stop elapsed timer and cleanup
   */
  private stopElapsedTimer(): void {
    if (this.elapsedTimerInterval) {
      window.clearTimeout(this.elapsedTimerInterval);
      this.elapsedTimerInterval = null;
    }
    this.generatingStartTime = 0;
    this.updateStatusMessage = null;
  }

  /**
   * Complete state - simple success message that auto-dismisses
   */
  private renderCompleteState(parent: HTMLElement): void {
    // Reset parent to row layout
    parent.removeClass('sa-flex-col');
    parent.addClass('sa-flex-row', 'sa-gap-12', 'sa-p-8', 'sa-px-12');

    // Success message only - auto-dismisses after 2 seconds
    const successMsg = parent.createSpan();
    successMsg.addClass('sa-text-base', 'sa-text-success', 'sa-flex-1', 'sa-flex-row', 'sa-gap-6');

    const checkIcon = successMsg.createDiv();
    checkIcon.addClass('sa-icon-16');
    setIcon(checkIcon, 'check');

    // Places runs to completion before this state; the other actions, and every
    // Apple Intelligence run, queue a job.
    successMsg.createSpan({
      text: this.selectedActionId === 'places.extract_candidates'
        ? 'Analysis complete'
        : this.selectedActionId ? 'AI action queued'
        : this.selectedCli === 'apple' ? 'AI comment queued' : 'AI comment added',
    });

    // Auto-dismiss after 2 seconds (shorter since no action needed)
    window.setTimeout(() => {
      if (this.state === 'complete') {
        this.contentEl?.remove();
      }
    }, 2000);
  }

  /**
   * Auth required state
   */
  private renderAuthRequiredState(parent: HTMLElement): void {
    // Apple Intelligence has no sign-in and a provider key is set up in
    // settings; handleGenerate never lands here for either.
    if (!this.options || !this.selectedCli || this.selectedCli === 'apple' || isByokStoredProviderId(this.selectedCli)) return;

    // Reset parent to row layout
    parent.removeClass('sa-flex-col');
    parent.addClass('sa-flex-row', 'sa-gap-12', 'sa-p-8', 'sa-px-12');

    // Back button
    const backBtn = this.createIconButton(parent, 'arrow-left', 'Back');
    backBtn.addEventListener('click', () => {
      this.state = 'default';
      this.renderCurrentState();
    });
    backBtn.addEventListener('mouseenter', () => {
      backBtn.removeClass('sa-bg-transparent');
      backBtn.addClass('sa-bg-hover', 'sa-rounded-4');
    });
    backBtn.addEventListener('mouseleave', () => {
      backBtn.removeClass('sa-bg-hover', 'sa-rounded-4');
      backBtn.addClass('sa-bg-transparent');
    });

    // Warning message
    const message = parent.createSpan();
    message.addClass('sa-text-base', 'sa-text-warning', 'sa-flex-1');
    message.textContent = `${AI_CLI_INFO[this.selectedCli].displayName} requires authentication`;

    // Setup link
    const setupLink = parent.createEl('a', { text: 'Setup' });
    setupLink.href = AI_CLI_INFO[this.selectedCli].installUrl;
    setupLink.target = '_blank';
    setupLink.addClass('sa-text-sm', 'sa-text-accent');
    setupLink.addClass('acb-setup-link');
    // Hover underline handled by CSS .acb-setup-link:hover
  }

  // ============================================================================
  // Helper Methods
  // ============================================================================

  /**
   * Load the user's saved custom prompt presets once per banner render.
   * Populates the preset select and prefills an empty input with the
   * default preset. Failures are silent — presets are optional sugar.
   */
  private ensurePromptPresetsLoaded(): void {
    const loader = this.options?.loadSavedPrompts;
    if (this.promptPresetsRequested || !loader) return;
    this.promptPresetsRequested = true;
    loader().then((presets) => {
      if (presets.length === 0 || !this.promptPresetSelect) return;
      this.savedPromptOptions = presets;
      const ordered = [...presets].sort(
        (a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)),
      );
      for (const preset of ordered) {
        this.promptPresetSelect.createEl('option', {
          text: preset.isDefault ? `★ ${preset.name}` : preset.name,
          value: preset.id,
        });
      }
      this.promptPresetSelect.parentElement?.removeClass('sa-hidden');
      const defaultPreset = presets.find((p) => p.isDefault);
      if (defaultPreset && this.customPromptInput && !this.customPromptInput.value) {
        this.customPromptInput.value = defaultPreset.prompt;
        this.customPrompt = defaultPreset.prompt;
        this.promptPresetSelect.value = defaultPreset.id;
      }
    }).catch(() => {
      // Presets are optional; the custom input works without them.
    });
  }

  private createMinimalSelect(parent: HTMLElement): HTMLSelectElement {
    const select = parent.createEl('select');
    select.addClass('sa-p-0', 'sa-m-0', 'sa-text-base', 'sa-bg-transparent', 'sa-text-muted', 'sa-clickable');
    select.addClass('acb-minimal-select');
    return select;
  }

  private createIconButton(parent: HTMLElement, icon: string, title: string): HTMLElement {
    const button = parent.createEl('button');
    button.addClass('sa-p-0', 'sa-flex-center', 'sa-bg-transparent', 'sa-text-muted', 'sa-clickable', 'sa-transition');
    button.addClass('acb-icon-btn');
    button.setAttribute('aria-label', title);
    button.setAttribute('title', title);

    const iconEl = button.createDiv();
    iconEl.addClass('sa-icon-20');
    setIcon(iconEl, icon);

    return button;
  }

  private parseTypeSelectValue(value: string): { kind: 'comment'; type: AICommentType } | { kind: 'action'; id: AICommentBannerActionId } {
    if (value.startsWith('action:')) {
      return {
        kind: 'action',
        id: value.slice('action:'.length) as AICommentBannerActionId,
      };
    }
    return {
      kind: 'comment',
      type: value.replace(/^comment:/, '') as AICommentType,
    };
  }

  private getSelectedActionLabel(): string | null {
    if (!this.selectedActionId || !this.options?.actionItems) return null;
    return this.options.actionItems.find((item) => item.id === this.selectedActionId)?.label ?? null;
  }

  // ============================================================================
  // Event Handlers
  // ============================================================================

  private async handleGenerate(): Promise<void> {
    if (!this.options || !this.selectedType) return;

    const isAction = !!this.selectedActionId;

    // Validate custom prompt for custom type
    if (!isAction && this.selectedType === 'custom' && !this.customPrompt.trim()) {
      // Focus the input if empty
      this.customPromptInput?.focus();
      return;
    }

    // Check if multi-AI mode
    const isMultiAi = this.options.multiAiEnabled &&
      this.options.multiAiSelection &&
      this.options.multiAiSelection.length > 1;

    // For single AI mode, need selectedCli
    if ((!isMultiAi || isAction) && !this.selectedCli) return;

    // Get custom prompt if type is custom
    const customPrompt = !isAction && this.selectedType === 'custom' ? this.customPrompt.trim() : undefined;
    const webProvider = this.customWebProvider();
    const web = webProvider !== null && this.customWeb && !this.noWebModels.get(webProvider);

    this.state = 'generating';
    this.abortController = new AbortController();
    this.renderCurrentState();

    try {
      if (isAction && this.selectedActionId && this.selectedCli && this.options.onRunAction) {
        // Persist the tag language when a tags run fires so the choice sticks.
        if (this.selectedActionId === 'tags.suggest_apply') {
          this.options.onTagLanguageChange?.(this.selectedLanguage);
        }
        await this.options.onRunAction(this.selectedActionId, this.selectedCli, this.selectedLanguage);
      } else if (isMultiAi && this.options.onGenerateMulti && this.options.multiAiSelection) {
        // Multi-AI parallel generation
        await this.options.onGenerateMulti(this.options.multiAiSelection, this.selectedType, customPrompt, this.selectedLanguage);
      } else if (this.selectedCli) {
        // Single AI generation
        await this.options.onGenerate(this.selectedCli, this.selectedType, customPrompt, this.selectedLanguage, web);
      }
      // A cancel mid-run already reset the state to 'default' — keep it.
      if (this.state === 'generating') this.state = 'complete';
      // Web access was for that run; one that failed keeps it, like its prompt.
      this.customWeb = false;
    } catch (error) {
      if (
        this.selectedCli !== 'apple' &&
        !isByokStoredProviderId(this.selectedCli) &&
        error instanceof Error &&
        error.message.includes('not authenticated')
      ) {
        this.state = 'authRequired';
      } else {
        this.state = 'default';
      }
    }

    this.abortController = null;
    this.renderCurrentState();
  }

  private handleCancel(): void {
    this.stopElapsedTimer();
    this.abortController?.abort();
    // The run's real controller lives with the caller so it survives
    // re-renders; cancel must reach it from a resumed banner too.
    this.options?.onCancelRun?.();
    this.state = 'default';
    this.renderCurrentState();
  }

  // ============================================================================
  // Public Methods
  // ============================================================================

  /**
   * Adopt an externally-owned run that started elsewhere (e.g. the review
   * modal's extract CTA): switch an idle banner to the generating UI so the
   * card monitors the run. No-op unless the banner sits in 'default' —
   * a dismissed banner stays dismissed and a running one keeps its state.
   */
  resumeRun(run: {
    startTime: number;
    status: string;
    actionId?: AICommentBannerActionId | null;
  }): void {
    if (this.state !== 'default' || !this.contentEl) return;
    if (run.actionId) this.selectedActionId = run.actionId;
    this.generatingStartTime = run.startTime;
    this.state = 'generating';
    this.renderCurrentState();
    if (run.status) this.updateStatusMessage?.(run.status);
  }

  updateProgress(progress: AICommentProgress): void {
    if (!this.options) return;
    this.options.progress = progress;

    // Update status message if in generating state
    if (this.state === 'generating' && this.updateStatusMessage && progress.status) {
      this.updateStatusMessage(progress.status);
    }
  }

  setState(state: AICommentBannerState): void {
    // Stop timer when leaving generating state
    if (this.state === 'generating' && state !== 'generating') {
      this.stopElapsedTimer();
    }
    this.state = state;
    this.renderCurrentState();
  }

  getState(): AICommentBannerState {
    return this.state;
  }

  getAbortSignal(): AbortSignal | undefined {
    return this.abortController?.signal;
  }

  destroy(): void {
    this.stopElapsedTimer();
    this.abortController?.abort();
    this.syncWebOption = null;
    this.contentEl?.remove();
    this.container = null;
    this.contentEl = null;
    this.options = null;
  }
}
