/**
 * Settings → "AI agents (MCP)": the remote MCP connector's address (with a
 * copy button), the web page that lists and ends agent connections, and the
 * setup guide. Same three rows as the desktop app and the browser extension.
 * Shown signed in or not: connecting an agent signs in on the web.
 */
import { Notice } from 'obsidian';
import type { SettingDefinitionItem } from 'obsidian';
import { currentLocale, t } from '../i18n';

export const MCP_SERVER_URL = 'https://mcp.social-archive.org/mcp';
export const CONNECTED_APPS_URL = 'https://social-archive.org/connect/apps';

/** The guide in the plugin's own language (docs exist for en/ko/ja). */
export function agentGuideUrl(): string {
  return `https://docs.social-archive.org/${currentLocale()}/guide/ai-connectors`;
}

async function copyServerAddress(): Promise<void> {
  try {
    await navigator.clipboard.writeText(MCP_SERVER_URL);
    new Notice(t('st.agents.server.copied'));
  } catch {
    // Clipboard can be unavailable (permissions); show the address instead.
    new Notice(MCP_SERVER_URL, 10_000);
  }
}

export function agentConnectorSettingDefinitions(): SettingDefinitionItem[] {
  return [{
    type: 'group',
    heading: t('st.agents.heading'),
    items: [
      {
        name: t('st.agents.server.name'),
        desc: t('st.agents.server.desc'),
        aliases: ['MCP', 'connector', 'Claude', 'ChatGPT'],
        render: (setting): void => {
          // Next to the description, not inside it: whatever sets `desc` cannot wipe it.
          setting.infoEl.createDiv({ cls: 'setting-item-description' })
            .createEl('code', { text: MCP_SERVER_URL });
          setting.addButton(button => button
            .setButtonText(t('st.agents.server.copy'))
            .onClick(() => {
              void copyServerAddress();
            }));
        },
      },
      {
        name: t('st.agents.apps.name'),
        desc: t('st.agents.apps.desc'),
        render: (setting): void => {
          setting.addButton(button => button
            .setButtonText(t('st.agents.open'))
            .onClick(() => {
              window.open(CONNECTED_APPS_URL, '_blank');
            }));
        },
      },
      {
        name: t('st.agents.guide.name'),
        desc: t('st.agents.guide.desc'),
        render: (setting): void => {
          setting.addButton(button => button
            .setButtonText(t('st.agents.open'))
            .onClick(() => {
              window.open(agentGuideUrl(), '_blank');
            }));
        },
      },
    ],
  }];
}
