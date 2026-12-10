import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { ButtonComponent } from 'obsidian';

const { notices } = vi.hoisted(() => ({ notices: [] as string[] }));

// The plugin mock's Setting has no buttons and its Notice records nothing.
vi.mock('obsidian', async () => {
  const actual = await vi.importActual<typeof import('obsidian')>('obsidian');
  class ButtonSetting extends actual.Setting {
    addButton(cb: (button: ButtonComponent) => unknown): this {
      const el = document.createElement('button');
      let click: (() => unknown) | null = null;
      el.addEventListener('click', () => void click?.());
      const button = {
        buttonEl: el,
        setButtonText: (text: string) => {
          el.textContent = text;
          return button;
        },
        onClick: (callback: () => unknown) => {
          click = callback;
          return button;
        },
      };
      this.controlEl.appendChild(el);
      cb(button as unknown as ButtonComponent);
      return this;
    }
  }
  class RecordingNotice {
    constructor(message: string) {
      notices.push(message);
    }
  }
  return { ...actual, Setting: ButtonSetting, Notice: RecordingNotice };
});

import { __setLanguageForTests } from '../../i18n';
import { renderSettingDefinitions } from '../../settings/settingDefinitionRenderer';
import {
  CONNECTED_APPS_URL,
  MCP_SERVER_URL,
  agentConnectorSettingDefinitions,
} from '../../settings/AgentConnectorSettingsSection';

function renderSection(): HTMLElement {
  const container = document.createElement('div');
  renderSettingDefinitions(container, agentConnectorSettingDefinitions());
  return container;
}

function row(container: HTMLElement, name: string): HTMLElement | undefined {
  return Array.from(container.querySelectorAll<HTMLElement>('.setting-item:not(.setting-item-heading)')).find(
    (el) => el.querySelector('.setting-item-name')?.textContent === name,
  );
}

function clickButton(rowEl: HTMLElement | undefined): void {
  const el = rowEl?.querySelector('button');
  expect(el).not.toBeNull();
  el?.click();
}

describe('AI agents (MCP) settings', () => {
  let writeText: Mock<[string], Promise<void>>;

  beforeEach(() => {
    notices.length = 0;
    writeText = vi.fn<[string], Promise<void>>().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    vi.spyOn(window, 'open').mockReturnValue(null);
  });

  afterEach(() => {
    __setLanguageForTests(null);
    vi.restoreAllMocks();
    Reflect.deleteProperty(navigator, 'clipboard');
  });

  it('renders the heading and the three rows, with the server address on screen', () => {
    __setLanguageForTests('en');
    const container = renderSection();

    const heading = container.querySelector('.setting-item-heading .setting-item-name');
    expect(heading?.textContent).toBe('AI agents (MCP)');
    const names = Array.from(container.querySelectorAll('.setting-item:not(.setting-item-heading) .setting-item-name'))
      .map((el) => el.textContent);
    expect(names).toEqual(['Server address', 'Connected apps', 'Setup guide']);
    expect(row(container, 'Server address')?.querySelector('code')?.textContent).toBe(MCP_SERVER_URL);
    expect(row(container, 'Server address')?.querySelector('button')?.textContent).toBe('Copy');
    expect(row(container, 'Connected apps')?.querySelector('button')?.textContent).toBe('Open');
  });

  it('copies the exact server address and confirms it', async () => {
    __setLanguageForTests('en');
    clickButton(row(renderSection(), 'Server address'));

    await vi.waitFor(() => expect(notices).toEqual(['Server address copied']));
    expect(writeText).toHaveBeenCalledWith('https://mcp.social-archive.org/mcp');
  });

  it('shows the address in a notice when the clipboard refuses', async () => {
    __setLanguageForTests('en');
    writeText.mockRejectedValue(new Error('denied'));
    clickButton(row(renderSection(), 'Server address'));

    await vi.waitFor(() => expect(notices).toEqual([MCP_SERVER_URL]));
  });

  it('opens the connected apps page', () => {
    __setLanguageForTests('en');
    clickButton(row(renderSection(), 'Connected apps'));

    expect(window.open).toHaveBeenCalledWith(CONNECTED_APPS_URL, '_blank');
    expect(CONNECTED_APPS_URL).toBe('https://social-archive.org/connect/apps');
  });

  it.each([
    ['ko', '설정 가이드', 'ko'],
    // The tab stays English for Japanese; only the guide is Japanese.
    ['ja', 'Setup guide', 'ja'],
    ['en-gb', 'Setup guide', 'en'],
    ['de', 'Setup guide', 'en'],
  ])('opens the setup guide in the Obsidian language (%s)', (lang, rowName, docsLang) => {
    __setLanguageForTests(lang);
    clickButton(row(renderSection(), rowName));

    expect(window.open).toHaveBeenCalledWith(`https://docs.social-archive.org/${docsLang}/guide/ai-connectors`, '_blank');
  });
});
