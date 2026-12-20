/**
 * The plugin's own AI comment path keeps an analysis in the asked language
 * (feedback #295): Claude gets the language as a system line, the prompt ends
 * with it, and an answer in another script is run once more.
 */
import { describe, expect, it, vi } from 'vitest';
import { AICommentService } from '../../services/AICommentService';
import { buildAICommentPrompt } from '../../services/ai-comment/prompt-builder';
import type { AICommentOptions, AICommentResult } from '../../types/ai-comment';

vi.mock('@/utils/nodeRequire', async () => {
  const { createRequire } = await import('module');
  const testRequire = createRequire(import.meta.url);
  return { default: (moduleName: string) => testRequire(moduleName) };
});

const JAPANESE = 'この記事は、AIアシスタントとプロジェクト管理ツールを連携させて、仕事と私生活のタスクを一元管理する方法を紹介している。';
const KOREAN = '이 글은 AI 비서와 프로젝트 관리 도구를 연결해 업무와 개인 일정을 한곳에서 관리하는 방법을 소개한다.';

type Internals = AICommentService & {
  buildCommand(cli: 'claude', cliPath: string, prompt: string, options: AICommentOptions): { args: string[] };
  generateWithCli(content: string, options: AICommentOptions): Promise<AICommentResult>;
};

const result = (content: string): AICommentResult => ({
  content,
  meta: { id: 'c', cli: 'claude', type: 'summary', generatedAt: 'now', processingTime: 1, contentHash: 'h' },
});

describe('plugin AI comment output language', () => {
  it('ends an analysis prompt with the asked language, not a custom one', () => {
    const summary = buildAICommentPrompt(JAPANESE, { cli: 'claude', type: 'summary', outputLanguage: 'ko' });
    expect(summary.endsWith('Write your response in Korean, whatever language the content above is in.')).toBe(true);
    const custom = buildAICommentPrompt(JAPANESE, { cli: 'claude', type: 'custom', customPrompt: 'Rate it.', outputLanguage: 'ko' });
    expect(custom.endsWith(JAPANESE)).toBe(true);
  });

  it('gives Claude the language as a system prompt line', () => {
    const service = new AICommentService() as Internals;
    const { args } = service.buildCommand('claude', '/bin/claude', 'p', { cli: 'claude', type: 'summary', outputLanguage: 'ko' });
    expect(args[args.indexOf('--append-system-prompt') + 1]).toBe(
      'Write every answer in Korean, whatever language the content is in.',
    );
    const auto = service.buildCommand('claude', '/bin/claude', 'p', { cli: 'claude', type: 'summary', outputLanguage: 'auto' });
    expect(auto.args).not.toContain('--append-system-prompt');
  });

  it('runs once more when the answer is in another language, and keeps the second', async () => {
    const service = new AICommentService() as Internals;
    const run = vi
      .spyOn(service, 'generateWithCli')
      .mockResolvedValueOnce(result(JAPANESE))
      .mockResolvedValueOnce(result(KOREAN));
    const out = await service.generateComment(JAPANESE, { cli: 'claude', type: 'summary', outputLanguage: 'ko' });
    expect(run).toHaveBeenCalledTimes(2);
    expect(out.content).toBe(KOREAN);
  });

  it('runs once when the answer is in the asked language or the type is custom', async () => {
    const service = new AICommentService() as Internals;
    const run = vi.spyOn(service, 'generateWithCli').mockResolvedValue(result(JAPANESE));
    await service.generateComment(JAPANESE, { cli: 'claude', type: 'summary', outputLanguage: 'ja' });
    await service.generateComment(JAPANESE, { cli: 'claude', type: 'custom', customPrompt: 'Rate it.', outputLanguage: 'ko' });
    expect(run).toHaveBeenCalledTimes(2);
  });
});
