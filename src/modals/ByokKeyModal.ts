/**
 * Paste one provider's API key. The key is saved under our own secret id
 * (social-archiver-<provider>), so the user never meets Obsidian's secret
 * "ID" field, which reads like an id the provider issues.
 *
 * A user endpoint (the user's own OpenAI-compatible server) asks for its
 * address and an optional key instead, and resolves with the value to store
 * (`encodeByokEndpoint`: both together, so the address never sits in synced
 * settings).
 *
 * Resolves with the trimmed key, or null when cancelled — never with the
 * modal: Obsidian components are thenables.
 */
import { Modal, type App } from 'obsidian';
import { t } from '../i18n';
import { BYOK_PROVIDERS, encodeByokEndpoint, type ByokProviderId } from '../vendor/byok-ai-core';

/** `address`: a user endpoint's current server, prefilled when changing it (its key never is). */
export function openByokKeyModal(app: App, provider: ByokProviderId, address?: string): Promise<string | null> {
  return new Promise((resolve) => {
    new ByokKeyModal(app, provider, resolve, address).open();
  });
}

export class ByokKeyModal extends Modal {
  private settled = false;

  constructor(
    app: App,
    private readonly provider: ByokProviderId,
    private readonly onResult: (key: string | null) => void,
    private readonly address?: string,
  ) {
    super(app);
  }

  onOpen(): void {
    if (BYOK_PROVIDERS[this.provider].userEndpoint) {
      this.openEndpoint();
      return;
    }
    const { label, keyPrefixHint } = BYOK_PROVIDERS[this.provider];
    this.modalEl.addClass('sa-byok-key-modal');
    this.setTitle(t('byok.keyModal.title', { provider: label }));
    this.contentEl.createEl('p', {
      cls: 'setting-item-description',
      text: t('byok.keyModal.desc', { provider: label }),
    });
    const input = this.contentEl.createEl('input', {
      type: 'password',
      attr: {
        placeholder: `${keyPrefixHint}…`,
        autocomplete: 'off',
        spellcheck: 'false',
        'aria-label': t('byok.keyModal.title', { provider: label }),
      },
    });
    const error = this.contentEl.createDiv({ cls: ['setting-item-description', 'mod-warning'] });

    const submit = (): void => {
      const key = input.value.trim();
      if (!key) {
        error.setText(t('byok.keyModal.empty'));
        input.focus();
        return;
      }
      this.finish(key);
    };
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        submit();
      }
    });

    const buttons = this.contentEl.createDiv({ cls: 'modal-button-container' });
    buttons.createEl('button', { text: t('byok.keyModal.cancel') }).addEventListener('click', () => this.finish(null));
    buttons.createEl('button', { cls: 'mod-cta', text: t('byok.keyModal.save') }).addEventListener('click', submit);
    input.focus();
  }

  /** Address (required) and key (optional) for the user's own server. */
  private openEndpoint(): void {
    this.modalEl.addClass('sa-byok-key-modal');
    this.setTitle(t('byok.endpointModal.title'));
    this.contentEl.createEl('p', { cls: 'setting-item-description', text: t('byok.endpointModal.desc') });
    const field = (label: string, attr: Record<string, string>): HTMLInputElement => {
      const wrap = this.contentEl.createEl('label', { cls: 'sa-byok-endpoint-field' });
      wrap.createDiv({ cls: 'setting-item-name', text: label });
      return wrap.createEl('input', { attr: { autocomplete: 'off', spellcheck: 'false', 'aria-label': label, ...attr } });
    };
    const address = field(t('byok.endpointModal.address'), {
      type: 'url',
      inputmode: 'url',
      placeholder: 'http://192.168.1.10:11434',
    });
    address.value = this.address ?? '';
    const key = field(t('byok.endpointModal.key'), { type: 'password' });
    const error = this.contentEl.createDiv({ cls: ['setting-item-description', 'mod-warning'] });

    const submit = (): void => {
      const stored = encodeByokEndpoint({ baseUrl: address.value, apiKey: key.value });
      if (!stored) {
        error.setText(t('byok.endpointModal.invalid'));
        address.focus();
        return;
      }
      this.finish(stored);
    };
    for (const input of [address, key]) {
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.isComposing) {
          event.preventDefault();
          submit();
        }
      });
    }
    const buttons = this.contentEl.createDiv({ cls: 'modal-button-container' });
    buttons.createEl('button', { text: t('byok.keyModal.cancel') }).addEventListener('click', () => this.finish(null));
    buttons.createEl('button', { cls: 'mod-cta', text: t('byok.keyModal.save') }).addEventListener('click', submit);
    address.focus();
  }

  onClose(): void {
    this.contentEl.empty();
    this.settle(null);
  }

  private finish(key: string | null): void {
    this.settle(key);
    this.close();
  }

  private settle(key: string | null): void {
    if (this.settled) return;
    this.settled = true;
    this.onResult(key);
  }
}
