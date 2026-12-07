import type { TFile } from 'obsidian';
import type { AuthorNoteService } from '@/services/AuthorNoteService';
import type { WorkersAPIClient } from '@/services/WorkersAPIClient';
import type { UserAuthorProfile } from '@/types/author-profile';
import type { SavedProfileNoteCatchUp } from '@/plugin/profiles/SavedProfileNoteCatchUp';

export class AuthorProfileSyncService {
  constructor(
    private readonly apiClient: WorkersAPIClient,
    private readonly authorNoteService: AuthorNoteService,
    private readonly beforeApply?: (authorKey: string) => void,
    private readonly catchUp?: Pick<SavedProfileNoteCatchUp, 'run'>,
  ) {}

  async syncAllFromServer(): Promise<void> {
    const result = await this.apiClient.getUserAuthorProfiles();
    const authorNotes = await this.applyAll(result.profiles);
    // After apply: the author notes exist, so the profile notes can link to them.
    await this.catchUp?.run(result.profiles, authorNotes);
  }

  async applyInboundProfile(profile: UserAuthorProfile): Promise<void> {
    this.beforeApply?.(profile.authorKey);
    await this.authorNoteService.upsertFromSyncedProfile(profile);
  }

  async applyProfiles(profiles: UserAuthorProfile[]): Promise<void> {
    await this.applyAll(profiles);
  }

  /** @returns the author note of each applied profile, by authorKey */
  private async applyAll(profiles: UserAuthorProfile[]): Promise<Map<string, TFile>> {
    const authorNotes = new Map<string, TFile>();
    const failures: Array<{ authorKey: string; error: string }> = [];

    for (const profile of profiles) {
      try {
        this.beforeApply?.(profile.authorKey);
        const file = await this.authorNoteService.upsertFromSyncedProfile(profile);
        if (file) authorNotes.set(profile.authorKey, file);
      } catch (error) {
        failures.push({
          authorKey: profile.authorKey,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    // One summary line instead of one error per profile — a systemic cause
    // (rate limit, folder problem) otherwise floods the console every sync.
    if (failures.length > 0) {
      console.warn(
        `[AuthorProfileSync] ${failures.length}/${profiles.length} profile(s) failed to apply — skipped`,
        failures.slice(0, 5),
      );
    }
    return authorNotes;
  }
}
